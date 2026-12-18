import { walletCopy } from '../copy/wallets';
import { vaultTabCopy } from '../copy/vaults';
import { vaultSnapshotOf } from '../wallet/vaultBalance';
import type { VaultEntry } from '../wallet/vaultEntries';
import { formatCountdown } from '../vaults/format';
import type { VaultSummary } from '../vaultbook/types';
import type { HomeBannerSpec } from './banners';
import { buildHome, type HomeInput, type HomeModel } from './model';

const copy = walletCopy.vaultHome;

/** Home's own model fed with one vault's last read, so the hero and the holdings follow the wallet rules. */
export function vaultHomeModel(
  input: Omit<HomeInput, 'snapshots' | 'discovered' | 'unreachable' | 'activeChainId'>,
  summary: VaultSummary | undefined,
): HomeModel {
  const snapshot = summary === undefined ? null : vaultSnapshotOf(summary);
  const chainId = snapshot?.chainId ?? input.chains[0]?.id ?? 0;
  return buildHome({
    ...input,
    activeChainId: chainId,
    chains: input.chains.filter((chain) => chain.id === chainId),
    snapshots: snapshot === null ? {} : { [String(chainId)]: snapshot },
    discovered: [],
    unreachable: [],
  });
}

export type VaultTileKey = 'withdraw' | 'receive' | 'topUp' | 'details';

export interface VaultTileStates {
  disabled: Readonly<Record<VaultTileKey, boolean>>;
  /** Why Withdraw is off, in words, or null when it is on. */
  withdrawReason: string | null;
  /** The vault does not match what was set up, so nothing may be sent to it. */
  mismatch: boolean;
}

/** Which tiles work. Nothing on this screen signs; the flows the tiles open do. */
export function vaultTileStates(input: {
  entry: VaultEntry;
  summary: VaultSummary | undefined;
  offline: boolean;
}): VaultTileStates {
  const { entry, summary, offline } = input;
  const mismatch = entry.state === 'mismatch' || summary?.status === 'mismatch';
  const noGuardian = summary?.status === 'no-guardian';
  const empty = summary?.balance === 0n;
  const withdrawReason = mismatch
    ? null
    : offline
      ? copy.withdrawOffline
      : noGuardian
        ? vaultTabCopy.dashboard.withdrawNeedsGuardian
        : empty
          ? copy.withdrawEmpty
          : null;
  return {
    mismatch,
    withdrawReason,
    disabled: {
      withdraw: mismatch || withdrawReason !== null,
      receive: mismatch,
      topUp: mismatch,
      details: false,
    },
  };
}

/** The vault's own notices, first in the stack: a mismatch outranks a withdrawal that is waiting. */
export function vaultNotices(
  summary: VaultSummary | undefined,
  tiles: VaultTileStates,
  nowSeconds: number,
) {
  const specs: HomeBannerSpec[] = [];
  if (tiles.mismatch) {
    specs.push({
      id: 'vault-mismatch',
      variant: 'danger',
      title: copy.mismatchTitle,
      message: copy.mismatchBody,
      action: { label: copy.openVault, kind: 'open-vault' },
    });
  }
  const first = summary?.queue[0];
  if (summary !== undefined && first !== undefined) {
    const left = first.readyAt - nowSeconds;
    specs.push({
      id: 'vault-waiting',
      variant: 'warning',
      title: copy.waitingTitle(summary.queue.length),
      message: left > 0 ? copy.waitingBody(formatCountdown(left)) : copy.readyNow,
      action: { label: copy.openVault, kind: 'open-vault' },
    });
  }
  return specs;
}
