import type { PairingResult } from './manager';

export interface WalletConnectGateway {
  /** Pairs and resolves when the dapp's proposal arrived, or with why it did not. */
  pair(uri: string): Promise<PairingResult>;
}

export interface AttachableGateway extends WalletConnectGateway {
  /** The unlocked persona's manager, or null on lock. */
  attach(manager: { pairAndWait(uri: string): Promise<PairingResult> } | null): void;
}

/**
 * What screens call to start a pairing. The manager only exists while a persona is unlocked,
 * so the gateway holds it for them and answers "unreachable" when there is none.
 */
export function createWalletConnectGateway(): AttachableGateway {
  let manager: Parameters<AttachableGateway['attach']>[0] = null;
  return {
    attach(next) {
      manager = next;
    },
    pair: (uri) =>
      manager === null
        ? Promise.resolve({ ok: false, code: 'relay_unreachable' })
        : manager.pairAndWait(uri),
  };
}
