import type { VaultQueueQuery, VaultQueueResult } from '../vaults/serverQueue';

const freshMs = 20_000;
/** The server counts a minute; a page this old is still checked against the chain by the caller. */
const staleMs = 5 * 60_000;
const coolDownMs = 60_000;

interface Kept {
  result: VaultQueueResult;
  at: number;
}

/**
 * Puts a short memory in front of the queue endpoint. The Vault tab, the alerts poll and the
 * vault actions all ask for the same vault, and the server allows only a few reads a minute from
 * one address, which phones on one network share. A page under twenty seconds old answers
 * again without a request. After a 429 nothing is sent for a minute: the last good page is
 * served meanwhile, and the caller still proves every item against the chain, so an old page
 * costs speed at worst. Every vault is treated alike, real or decoy, so the memory leaks nothing.
 */
export function createQueueCache(deps: {
  run: (query: VaultQueueQuery) => Promise<VaultQueueResult>;
  nowMs: () => number;
}): (query: VaultQueueQuery) => Promise<VaultQueueResult> {
  const kept = new Map<string, Kept>();
  let coolUntil = 0;
  const limited: VaultQueueResult = { ok: false, reason: 'rate-limited' };

  return async (query) => {
    const key = [query.chainId, query.safe, query.delay, query.fromNonce].join('|').toLowerCase();
    const now = deps.nowMs();
    const last = kept.get(key);
    const usable = last !== undefined && now - last.at <= staleMs ? last.result : null;
    if (last !== undefined && usable === null) kept.delete(key);
    if (last !== undefined && usable !== null && now - last.at <= freshMs) return usable;
    if (now < coolUntil) return usable ?? limited;

    const result = await deps.run(query);
    if (result.ok) {
      kept.set(key, { result, at: deps.nowMs() });
    } else if (result.reason === 'rate-limited') {
      coolUntil = deps.nowMs() + coolDownMs;
      return usable ?? result;
    }
    return result;
  };
}
