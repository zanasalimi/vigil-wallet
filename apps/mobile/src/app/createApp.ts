import Constants from 'expo-constants';

import * as signerModule from '../../modules/signer';
import { readBackendConfig } from '../api/config';
import { createStackTracker, type StackTracker } from '../nav/stackTracker';
import { createShell, type Shell } from '../shell/controller';
import { listedTokensFor } from '../tokens/lists';
import { chainById, nativeInfo } from '../chains/chains';
import { coreIsBroadGrant, coreLimitApproval } from '../signing/coreLimit';
import { createNativeSigning } from '../signing/native';
import { createPromptBus, type PromptBus } from '../signing/ui/promptBus';
import { corePermit2Reads } from '../signing/corePermit2';
import { coreRiskSubjects } from '../signing/riskSubjects';
import { createSigningService } from '../signing/service';
import type { IntentAsset } from '../signing/intent';
import type { SigningAsset } from '../signing/signer';
import type { SigningService } from '../signing/types';
import type { Vault } from '../vault/vault';
import { createWalletConnectGateway } from '../walletconnect/gateway';
import { knownDappDomains } from '../walletconnect/knownDomains';
import { metadataUrlFor, walletConnectMetadata } from '../walletconnect/metadata';
import { checkPairing } from '../walletconnect/pairing';
import { readProjectId } from '../walletconnect/projectId';
import { createWalletConnectRuntime } from '../walletconnect/runtime';
import { createTokenGateway } from '../walletconnect/tokenGateway';
import { createDappBus, type DappBus } from '../walletconnect/ui/dappBus';
import { createBaseServices, type BaseServices } from './createServices';

export interface App {
  shell: Shell;
  vault: Vault;
  base: BaseServices;
  /** For WalletConnect requests, once its client is wired in. */
  signing: SigningService;
  /** The questions signing asks before the native sheet; the root layout shows them. */
  prompts: PromptBus;
  /** What WalletConnect asks the user: connect sheets, refusals and toasts. */
  dappPrompts: DappBus;
  /** The open screens, read when the app locks so they can be put back after the next unlock. */
  stack: StackTracker;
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
  const gateway = createWalletConnectGateway();
  const base = createBaseServices(nativeSigning, vault, gateway, signerModule);
  const prompts = createPromptBus();
  const dappPrompts = createDappBus();
  const signing = createSigningService({
    signing: nativeSigning,
    access: base.access,
    prompts: prompts.prompts,
    knownAssets,
    intentAssets,
    limitApproval: coreLimitApproval,
    isBroadGrant: coreIsBroadGrant,
    verdict: base.backend.verdict,
    risk: base.backend.risk,
    riskSubjects: coreRiskSubjects,
    permit2Reads: corePermit2Reads,
  });

  const extra = Constants.expoConfig?.extra;
  const metadata = walletConnectMetadata(
    metadataUrlFor(readBackendConfig(extra, __DEV__)?.walletConnectMetadataUrl ?? null, __DEV__),
  );
  const runtime = createWalletConnectRuntime({
    gateway,
    // Loaded on unlock, so no WalletConnect code runs while the wallet is locked.
    createKit: async (storage) => {
      if (metadata === null) throw new Error('metadata_url_missing');
      const { createWalletKitPort } = await import('../walletconnect/walletKitAdapter');
      const projectId = readProjectId(extra);
      return createWalletKitPort(storage, { projectId, metadata });
    },
    checkPairingUri: checkPairing,
    // The relay's own failure is reported at pairing; there is no separate reachability probe.
    isOnline: () => true,
    nowSeconds: () => Math.floor(Date.now() / 1000),
    scheduler: {
      nowMs: Date.now,
      after(ms, run) {
        const timer = setTimeout(run, ms);
        return () => {
          clearTimeout(timer);
        };
      },
    },
    phishing: () => base.backend.phishing.store.get(),
    knownDomains: knownDappDomains,
    accounts: async () => (await nativeSigning.accounts()).map((account) => account.address),
    signing,
    tokens: (session) => createTokenGateway({ access: base.access, persona: session.persona }),
    ui: dappPrompts.ui,
    pairingTimeoutMs: 15_000,
  });

  const stack = createStackTracker();
  const shell = createShell({
    vault,
    stack: () => stack.get(),
    clock: () => ({ wallMs: Date.now(), monotonicMs: monotonicMs() }),
    sleep: (ms) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }),
    walletConnect: {
      ...runtime,
      async start(session) {
        // The first address tells the personas apart without the app knowing which is which.
        const key = await nativeSigning
          .accounts()
          .then((accounts) => accounts[0]?.address.toLowerCase() ?? null)
          .catch(() => null);
        dappPrompts.releaseNotices(key);
        return runtime.start(session);
      },
      async stop() {
        // Nothing may stay open on screen once the wallet locks.
        prompts.cancelAll();
        dappPrompts.cancelAll();
        await runtime.stop();
      },
    },
    // A failed write stays pending and is retried by the next write and by the flush on lock.
    onSaveError: () => undefined,
  });
  return { shell, vault, base, prompts, dappPrompts, signing, stack };
}
