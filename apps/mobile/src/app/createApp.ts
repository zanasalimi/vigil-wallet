import * as signerModule from '../../modules/signer';
import { createShell, type Shell } from '../shell/controller';
import { listedTokensFor } from '../tokens/lists';
import { chainById, nativeInfo } from '../chains/chains';
import { coreLimitApproval } from '../signing/coreLimit';
import { createNativeSigning } from '../signing/native';
import { createPromptBus, type PromptBus } from '../signing/ui/promptBus';
import { createSigningService } from '../signing/service';
import type { IntentAsset } from '../signing/intent';
import type { SigningAsset } from '../signing/signer';
import type { SigningService } from '../signing/types';
import type { Vault } from '../vault/vault';
import { createBaseServices, type BaseServices } from './createServices';

export interface App {
  shell: Shell;
  vault: Vault;
  base: BaseServices;
  /** For WalletConnect requests, once its client is wired in. */
  signing: SigningService;
  /** The questions signing asks before the native sheet; the root layout shows them. */
  prompts: PromptBus;
}

const monotonicMs = (): number => performance.now();

function knownAssets(chainId: number): readonly SigningAsset[] {
  return listedTokensFor(chainId).map((token) => ({
    token: token.address,
    symbol: token.symbol,
    decimals: token.decimals,
    listed: true,
  }));
}

/** The native coin first, then the listed tokens, so the card offers only what the app can name. */
function intentAssets(chainId: number): readonly IntentAsset[] {
  const native = nativeInfo(chainById(chainId));
  return [
    { key: 'native', symbol: native.symbol, decimals: native.decimals, ref: { kind: 'native' } },
    ...listedTokensFor(chainId).map((token): IntentAsset => ({
      key: token.address,
      symbol: token.symbol,
      decimals: token.decimals,
      ref: { kind: 'erc20', token: token.address },
    })),
  ];
}

/** Wires the native signer into the shell and the production signing service. */
export function createApp(): App {
  const vault: Vault = signerModule;
  const nativeSigning = createNativeSigning(signerModule);
  const base = createBaseServices(nativeSigning, vault);
  const prompts = createPromptBus();
  const shell = createShell({
    vault,
    clock: () => ({ wallMs: Date.now(), monotonicMs: monotonicMs() }),
    sleep: (ms) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }),
    // The WalletConnect client is not started by the app yet; when it is, its manager goes here.
    walletConnect: null,
    // A failed write stays pending and is retried by the next write and by the flush on lock.
    onSaveError: () => undefined,
  });
  return {
    shell,
    vault,
    base,
    prompts,
    signing: createSigningService({
      signing: nativeSigning,
      access: base.access,
      prompts: prompts.prompts,
      knownAssets,
      intentAssets,
      limitApproval: coreLimitApproval,
      verdict: base.backend.verdict,
    }),
  };
}
