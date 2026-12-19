import { useCallback, useEffect, useRef, useState } from 'react';

import { useStore } from '../store/store';
import { useWallet } from '../wallet/context';
import { disconnectFailedCopy } from './copy';
import type { RelayState, WalletConnectGateway } from './gateway';
import type { SessionSummary } from './manager';
import type { WaitingRead } from './requests';

export type ConnectedAppsStatus = 'loading' | 'ready' | 'error';

export interface ConnectedAppsData {
  /** `loading` until the unlocked wallet's connection manager is running. */
  status: ConnectedAppsStatus;
  sessions: readonly SessionSummary[];
  relay: RelayState;
  /** Unix seconds, read when the list last changed. */
  now: number;
  /** Requests still reading the network, to show on their app's row. */
  waiting: readonly WaitingRead[];
  /** Requests whose read finished and whose sheet opened, as `topic:id`. */
  handedOver: readonly string[];
  /** Apps whose disconnect has not finished. A failed one stays listed. */
  disconnecting: ReadonlySet<string>;
  /** True while a disconnect of every app has not finished. */
  disconnectingAll: boolean;
  disconnect: (topic: string) => void;
  /** Disconnects exactly these apps; one that cannot be reached does not keep the others connected. */
  disconnectAll: (topics: readonly string[]) => void;
  /** Stops waiting on one request; its app is told it was rejected. */
  decline: (topic: string, id: number) => void;
  /** Runs the read a waiting request is stuck on again. */
  retryRead: (topic: string, id: number) => void;
  retry: () => void;
  /** Why the last disconnect did not go through, until dismissed. */
  failure: string | null;
  dismissFailure: () => void;
}

interface Snapshot {
  status: ConnectedAppsStatus;
  sessions: readonly SessionSummary[];
  now: number;
  waiting: readonly WaitingRead[];
  handedOver: readonly string[];
}

function readSnapshot(
  walletConnect: Pick<WalletConnectGateway, 'sessions' | 'ready' | 'waiting' | 'handedOver'>,
  nowMs: () => number,
): Snapshot {
  const now = Math.floor(nowMs() / 1000);
  try {
    if (!walletConnect.ready())
      return { status: 'loading', sessions: [], now, waiting: [], handedOver: [] };
    return {
      status: 'ready',
      sessions: walletConnect.sessions(),
      now,
      waiting: walletConnect.waiting(),
      handedOver: walletConnect.handedOver(),
    };
  } catch {
    return { status: 'error', sessions: [], now, waiting: [], handedOver: [] };
  }
}

/** The sessions of the unlocked wallet, kept current as the manager adds and removes them. */
export function useConnectedApps(): ConnectedAppsData {
  const { walletConnect, nowMs, connectivity } = useWallet();
  const [snapshot, setSnapshot] = useState(() => readSnapshot(walletConnect, nowMs));
  const [failure, setFailure] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState<ReadonlySet<string>>(new Set());
  const [disconnectingAll, setDisconnectingAll] = useState(false);
  const mounted = useRef(true);
  // The relay client reconnects by itself, so the device's own connection is the best signal.
  const offline = useStore(connectivity, (value) => value.offline);

  const refresh = useCallback(() => {
    setSnapshot(readSnapshot(walletConnect, nowMs));
  }, [walletConnect, nowMs]);

  useEffect(() => {
    mounted.current = true;
    refresh();
    const stop = walletConnect.subscribe(refresh);
    return () => {
      mounted.current = false;
      stop();
    };
  }, [walletConnect, refresh]);

  return {
    ...snapshot,
    relay: offline ? 'reconnecting' : 'ready',
    disconnecting,
    disconnectingAll,
    failure,
    dismissFailure: () => {
      setFailure(null);
    },
    retry: refresh,
    decline: (topic, id) => {
      walletConnect.declineRequest(topic, id);
    },
    retryRead: (topic, id) => {
      walletConnect.retryRead(topic, id);
    },
    // A failed disconnect leaves the session listed, which is the truthful state to show.
    disconnect: (topic) => {
      const domain = snapshot.sessions.find((session) => session.topic === topic)?.domain;
      setDisconnecting((current) => new Set(current).add(topic));
      walletConnect
        .disconnect(topic)
        .catch(() => {
          if (mounted.current) setFailure(disconnectFailedCopy(domain));
        })
        .finally(() => {
          if (!mounted.current) return;
          setDisconnecting((current) => {
            const next = new Set(current);
            next.delete(topic);
            return next;
          });
        });
    },
    disconnectAll: (topics) => {
      setDisconnectingAll(true);
      void Promise.allSettled(topics.map((topic) => walletConnect.disconnect(topic)))
        .then((results) => {
          if (mounted.current && results.some((result) => result.status === 'rejected')) {
            setFailure(disconnectFailedCopy());
          }
        })
        .finally(() => {
          if (mounted.current) setDisconnectingAll(false);
        });
    },
  };
}
