import { isAddressEqual } from 'viem';

import type { PersonaData } from '../store/persona';
import type { InstallFlags } from './cache';
import { matchFlags } from './match';
import { applyDrafts, expireExpected, type ApplyResult } from './state';
import type { AlertsData, ChainAddress, WatchedVault, WatchView } from './types';

function pushUnique(list: ChainAddress[], entry: ChainAddress): void {
  if (
    !list.some(
      (item) => item.chainId === entry.chainId && isAddressEqual(item.address, entry.address),
    )
  ) {
    list.push(entry);
  }
}

/**
 * What this persona's own stores say flags could concern: contracts it approved, tokens it
 * holds or has sent, and the vaults it owns. Another persona's data is never in reach.
 */
export function watchViewOf(persona: PersonaData, vaults: readonly WatchedVault[]): WatchView {
  const spenders: ChainAddress[] = [];
  const tokens: ChainAddress[] = [];
  for (const snapshot of Object.values(persona.approvals)) {
    for (const record of snapshot.records) {
      pushUnique(spenders, { chainId: snapshot.chainId, address: record.spender });
    }
  }
  for (const snapshot of Object.values(persona.balances)) {
    for (const held of snapshot.tokens) {
      pushUnique(tokens, { chainId: snapshot.chainId, address: held.token });
    }
  }
  for (const sent of persona.sent) {
    if (sent.token !== null) pushUnique(tokens, { chainId: sent.chainId, address: sent.token });
    pushUnique(spenders, { chainId: sent.chainId, address: sent.to });
  }
  return { spenders, tokens, vaults };
}

export interface MatchInput {
  cache: InstallFlags;
  alerts: AlertsData;
  persona: PersonaData;
  vaults: readonly WatchedVault[];
  nowMs: number;
}

/**
 * Matches the shared cache beyond this persona's watermark against this persona alone and
 * moves the watermark to the newest cached flag.
 */
export function matchPersona(input: MatchInput): ApplyResult {
  const { cache, alerts } = input;
  const fresh = cache.flags.filter((item) => BigInt(item.id) > alerts.watermark);
  const view = watchViewOf(input.persona, input.vaults);
  const drafts = matchFlags(fresh, view, alerts.ownCancels);
  const base = expireExpected(alerts, input.nowMs);
  const applied = applyDrafts(base, drafts, input.nowMs);
  const newest = cache.flags[cache.flags.length - 1];
  const watermark =
    newest !== undefined && BigInt(newest.id) > alerts.watermark
      ? BigInt(newest.id)
      : alerts.watermark;
  // A persona that has matched nothing yet has nothing to have missed.
  const behind = alerts.watermark > 0n && alerts.watermark < cache.droppedThrough;
  return {
    data: { ...applied.data, watermark, missed: alerts.missed || behind },
    notify: applied.notify,
  };
}
