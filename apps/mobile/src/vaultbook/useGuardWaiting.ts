import { useVaultsSnapshot } from './context';

/**
 * Withdrawals waiting on vaults this phone guards, for the Vault tab badge. It reads nothing when
 * the lists are not ready, so a failed read shows no number rather than a wrong one.
 */
export function useGuardWaiting(): number {
  const { state } = useVaultsSnapshot();
  const snapshot =
    state.status === 'ready' ? state.snapshot : state.status === 'error' ? state.last : null;
  return snapshot?.guarded.reduce((sum, vault) => sum + vault.queue.length, 0) ?? 0;
}
