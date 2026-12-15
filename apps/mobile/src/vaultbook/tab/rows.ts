import type { IconName } from '../../components/Icon';
import { vaultTabCopy } from '../../copy/vaults';
import { formatCountdown } from '../../vaults/format';
import type { VaultSummary } from '../types';

const text = vaultTabCopy.guarding;
const list = vaultTabCopy.dashboard.list;

export interface RowLook {
  status: string;
  statusIcon: IconName;
  statusWord: string;
  waiting: number;
}

/** One line for a guarded vault in the Guarding list. */
export function guardedRow(vault: VaultSummary): RowLook {
  const waiting = vault.queue.length;
  switch (vault.status) {
    case 'waiting':
      return {
        status: text.status.waiting(waiting),
        statusIcon: 'timer',
        statusWord: text.statusWord.waiting,
        waiting,
      };
    case 'waiting-to-join':
      return {
        status: text.status.waitingToJoin,
        statusIcon: 'timer',
        statusWord: text.statusWord.waitingToJoin,
        waiting: 0,
      };
    case 'not-reachable':
      return {
        status: text.status.notReachable,
        statusIcon: 'wifiOff',
        statusWord: text.statusWord.notReachable,
        waiting: 0,
      };
    case 'replaced':
      return {
        status: text.status.replaced,
        statusIcon: 'alert',
        statusWord: text.statusWord.replaced,
        waiting: 0,
      };
    case 'mismatch':
      return {
        status: text.status.mismatch,
        statusIcon: 'alert',
        statusWord: text.statusWord.mismatch,
        waiting: 0,
      };
    case 'quiet':
    case 'no-guardian':
      return {
        status: text.status.quiet,
        statusIcon: 'shieldCheck',
        statusWord: text.statusWord.quiet,
        waiting: 0,
      };
  }
}

/** One line for an owned vault in the My vaults list. */
export function ownedRow(vault: VaultSummary, now: number): RowLook {
  const waiting = vault.queue.length;
  if (vault.status === 'no-guardian') {
    return {
      status: list.noGuardian,
      statusIcon: 'alert',
      statusWord: text.statusWord.mismatch,
      waiting: 0,
    };
  }
  const first = vault.queue[0];
  if (vault.status === 'waiting' && first !== undefined) {
    return {
      status: list.waiting(waiting, formatCountdown(Math.max(0, first.readyAt - now))),
      statusIcon: 'timer',
      statusWord: text.statusWord.waiting,
      waiting,
    };
  }
  return {
    status: list.guardedBy(vault.peerName),
    statusIcon: 'shieldCheck',
    statusWord: text.statusWord.quiet,
    waiting: 0,
  };
}
