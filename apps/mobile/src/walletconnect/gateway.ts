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
 * What screens call to start a pairing. The manager only exists while a persona is unlocked, and
 * it appears a moment after the unlock. A pairing asked for in that moment, such as a link that
 * waited for the unlock, is held until the manager is attached. A lock that comes first answers
 * it "not started", so the caller can keep the link for the next unlock.
 */
export function createWalletConnectGateway(): AttachableGateway {
  let manager: Parameters<AttachableGateway['attach']>[0] = null;
  const held: ((next: Parameters<AttachableGateway['attach']>[0]) => void)[] = [];
  return {
    attach(next) {
      manager = next;
      held.splice(0).forEach((release) => {
        release(next);
      });
    },
    pair: (uri) =>
      manager === null
        ? new Promise<PairingResult>((resolve) => {
            held.push((next) => {
              resolve(next === null ? { ok: false, code: 'not_started' } : next.pairAndWait(uri));
            });
          })
        : manager.pairAndWait(uri),
  };
}
