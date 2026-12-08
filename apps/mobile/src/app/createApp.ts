import * as signerModule from '../../modules/signer';
import { createShell, type Shell } from '../shell/controller';
import { createNativeSigning } from '../signing/native';
import { createSigningService } from '../signing/service';
import type { SigningService } from '../signing/types';
import type { Vault } from '../vault/vault';
import { createBaseServices, type BaseServices } from './createServices';

export interface App {
  shell: Shell;
  vault: Vault;
  base: BaseServices;
  /** For WalletConnect requests, once its client is wired in. */
  signing: SigningService;
}

const monotonicMs = (): number => performance.now();

/** Wires the native signer into the shell and the production signing service. */
export function createApp(): App {
  const vault: Vault = signerModule;
  const nativeSigning = createNativeSigning(signerModule);
  const base = createBaseServices(nativeSigning, vault);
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
    signing: createSigningService({ signing: nativeSigning, access: base.access }),
  };
}
