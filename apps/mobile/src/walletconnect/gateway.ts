import type { WalletId } from '../../modules/signer';
import type { PairingResult, SessionSummary } from './manager';
import type { WaitingRead } from './requests';

export type RelayState = 'ready' | 'reconnecting';

/** What the connected apps screen reads and changes, as the manager offers it. */
export interface SessionControl {
  sessions(): SessionSummary[];
  disconnect(topic: string): Promise<void>;
  disconnectAll(): Promise<void>;
  /** Ends every session bound to a wallet, locally first. Used before the wallet is removed. */
  endSessionsFor?(walletId: WalletId): Promise<void>;
  onSessionsChanged(listener: () => void): () => void;
  waiting?(): readonly WaitingRead[];
  handedOver?(): readonly string[];
  declineRequest?(topic: string, id: number): void;
  retryRead?(topic: string, id: number): void;
}

export interface WalletConnectGateway {
  /** Pairs and resolves when the dapp's proposal arrived, or with why it did not. */
  pair(uri: string): Promise<PairingResult>;
  /** Empty while the wallet is locked or WalletConnect is not running. */
  sessions(): SessionSummary[];
  disconnect(topic: string): Promise<void>;
  disconnectAll(): Promise<void>;
  /** Ends the sessions of a wallet that is about to be removed; a locked wallet has none. */
  endSessionsFor(walletId: WalletId): Promise<void>;
  /** True once the unlocked wallet's manager is running, so an empty list means no apps. */
  ready(): boolean;
  /** Requests that are still reading the network, to show as waiting on their app. */
  waiting(): readonly WaitingRead[];
  /** Keys (`topic:id`) of the requests whose read finished and whose sheet opened. */
  handedOver(): readonly string[];
  /** The user's choice to stop waiting on one request. */
  declineRequest(topic: string, id: number): void;
  /** Runs the read a waiting request is stuck on again; nothing is signed or sent by it. */
  retryRead(topic: string, id: number): void;
  /** Calls the listener when the sessions, or whether they can be read at all, change. */
  subscribe(listener: () => void): () => void;
}

export interface AttachableGateway extends WalletConnectGateway {
  /** The unlocked persona's manager, or null on lock. */
  attach(
    manager: { pairAndWait(uri: string): Promise<PairingResult>; control?: SessionControl } | null,
  ): void;
}

/**
 * What screens call to start a pairing. The manager only exists while a persona is unlocked, and
 * it appears a moment after the unlock. A pairing asked for in that moment, such as a link that
 * waited for the unlock, is held until the manager is attached. A lock that comes first answers
 * it "not started", so the caller can keep the link for the next unlock. After a lock nothing is
 * held: a held request would outlive it and be released at the next unlock without the link
 * inbox's age and expiry checks, so it is answered "not started" at once and goes back through them.
 */
export function createWalletConnectGateway(): AttachableGateway {
  let manager: Parameters<AttachableGateway['attach']>[0] = null;
  let detached = false;
  const held: ((next: Parameters<AttachableGateway['attach']>[0]) => void)[] = [];
  const listeners = new Set<() => void>();
  let stopForwarding: () => void = () => undefined;
  const notify = () => {
    [...listeners].forEach((listener) => {
      listener();
    });
  };
  return {
    attach(next) {
      stopForwarding();
      manager = next;
      detached = next === null;
      stopForwarding = next?.control?.onSessionsChanged(notify) ?? (() => undefined);
      notify();
      held.splice(0).forEach((release) => {
        release(next);
      });
    },
    pair: (uri) => {
      if (manager !== null) return manager.pairAndWait(uri);
      if (detached) return Promise.resolve<PairingResult>({ ok: false, code: 'not_started' });
      return new Promise<PairingResult>((resolve) => {
        held.push((next) => {
          resolve(next === null ? { ok: false, code: 'not_started' } : next.pairAndWait(uri));
        });
      });
    },
    sessions: () => manager?.control?.sessions() ?? [],
    ready: () => manager?.control !== undefined,
    waiting: () => manager?.control?.waiting?.() ?? [],
    handedOver: () => manager?.control?.handedOver?.() ?? [],
    declineRequest: (topic, id) => {
      manager?.control?.declineRequest?.(topic, id);
    },
    retryRead: (topic, id) => {
      manager?.control?.retryRead?.(topic, id);
    },
    // A locked wallet has no client, so nothing could be disconnected; saying so beats a
    // silent success that leaves the app connected.
    disconnect: async (topic) => {
      const control = manager?.control;
      if (control === undefined) throw new Error('WalletConnect is not running');
      await control.disconnect(topic);
    },
    disconnectAll: async () => {
      const control = manager?.control;
      if (control === undefined) throw new Error('WalletConnect is not running');
      await control.disconnectAll();
    },
    endSessionsFor: async (walletId) => {
      await manager?.control?.endSessionsFor?.(walletId);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
