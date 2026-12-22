import { supportedChains } from '../chains/chains';
import type { ProtectionReason, ProtectionReasonEntry } from './status';

/** The words a per-network reason uses; a reason with no network speaks of the connection. */
export function networkNameOf(chainId: number | null): string {
  if (chainId === null) return 'your network';
  return supportedChains.find((chain) => chain.id === chainId)?.name ?? 'this network';
}

/** "A", "A and B" or "A, B and C". */
export function joinNames(names: readonly string[]): string {
  const rest = [...names];
  const last = rest.pop();
  if (last === undefined) return '';
  return rest.length === 0 ? last : `${rest.join(', ')} and ${last}`;
}

export interface ReasonGroup {
  reason: ProtectionReason;
  /** Every network the reason holds on, in the order the status lists them; empty for the rest. */
  chainIds: readonly number[];
}

/** One group per reason, so a reason that holds on four networks is one notice naming all four. */
export function groupReasons(reasons: readonly ProtectionReasonEntry[]): ReasonGroup[] {
  const groups: { reason: ProtectionReason; chainIds: number[] }[] = [];
  for (const entry of reasons) {
    let group = groups.find((item) => item.reason === entry.reason);
    if (group === undefined) {
      group = { reason: entry.reason, chainIds: [] };
      groups.push(group);
    }
    if (entry.chainId !== null && !group.chainIds.includes(entry.chainId)) {
      group.chainIds.push(entry.chainId);
    }
  }
  return groups;
}

/** The network words of a group: every name it holds on, or the one fallback for a global reason. */
export function groupNetworks(
  group: ReasonGroup,
  nameOf: (chainId: number | null) => string = networkNameOf,
): string {
  return group.chainIds.length === 0
    ? nameOf(null)
    : joinNames(group.chainIds.map((id) => nameOf(id)));
}
