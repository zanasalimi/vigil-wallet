import { useEffect, useState } from 'react';

import { useStore } from '../store/store';
import { useWallet } from '../wallet/context';
import { disconnectFailedCopy } from './copy';
import type { RelayState, WalletConnectGateway } from './gateway';
import type { SessionSummary } from './manager';

export interface ConnectedAppsData {
  sessions: readonly SessionSummary[];
  relay: RelayState;
  /** Unix seconds, read when the list last changed. */
  now: number;
  disconnect: (topic: string) => void;
  disconnectAll: () => void;
  /** Why the last disconnect did not go through, until dismissed. */
  failure: string | null;
  dismissFailure: () => void;
}

/** The sessions of the unlocked wallet, kept current as the manager adds and removes them. */
export function useConnectedApps(): ConnectedAppsData {
  const { walletConnect, nowMs, connectivity } = useWallet();
  const [snapshot, setSnapshot] = useState(() => readSessions(walletConnect, nowMs));
  const [failure, setFailure] = useState<string | null>(null);
  // The relay client reconnects by itself, so the device's own connection is the best signal.
  const offline = useStore(connectivity, (value) => value.offline);

  useEffect(() => {
    const refresh = () => {
      setSnapshot(readSessions(walletConnect, nowMs));
    };
    refresh();
    return walletConnect.subscribe(refresh);
  }, [walletConnect, nowMs]);

  return {
    ...snapshot,
    relay: offline ? 'reconnecting' : 'ready',
    failure,
    dismissFailure: () => {
      setFailure(null);
    },
    // A failed disconnect leaves the session listed, which is the truthful state to show.
    disconnect: (topic) => {
      const domain = snapshot.sessions.find((session) => session.topic === topic)?.domain;
      walletConnect.disconnect(topic).catch(() => {
        setFailure(disconnectFailedCopy(domain));
      });
    },
    disconnectAll: () => {
      walletConnect.disconnectAll().catch(() => {
        setFailure(disconnectFailedCopy());
      });
    },
  };
}

function readSessions(
  walletConnect: Pick<WalletConnectGateway, 'sessions'>,
  nowMs: () => number,
): Pick<ConnectedAppsData, 'sessions' | 'now'> {
  return { sessions: walletConnect.sessions(), now: Math.floor(nowMs() / 1000) };
}
