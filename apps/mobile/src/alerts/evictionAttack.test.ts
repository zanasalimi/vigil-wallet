import type { Flag } from '../api/flags';
import { fakeMatcher } from '../../test/fakes/matcher';
import { emptyPersona } from '../store/persona';
import { createStore } from '../store/store';
import { emptyInstallFlags, syncFlags, type InstallFlags } from './cache';
import { matchPersona } from './persona';
import { emptyAlerts } from './types';

// A thief who holds the owner phone queues a withdrawal from the victim's vault and, in the
// same blocks, queues several hundred cheap withdrawals on a vault of their own. The watcher
// publishes one flag per queued item and never merges them, so one sync brings more flags than
// the install cache keeps, and the cache keeps only the newest 500.
const victimSafe = '0x52908400098527886E0F7030069857D2E4169EE7' as const;
const victimDelay = '0xdAC17F958D2ee523a2206206994597C13D831ec7' as const;
const attackerSafe = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed' as const;
const chainId = 84532;

function queued(id: number, safe: `0x${string}`, nonce: number): Flag {
  return {
    id: String(id),
    chainId,
    address: safe,
    kind: 'vault_tx_queued',
    severity: 'red',
    blockNumber: BigInt(id),
    publishedAtMs: id,
    facts: { queue_nonce: String(nonce) },
  };
}

describe('a queued withdrawal on the open persona’s vault', () => {
  it('still becomes a Red alert when a flood of other vault flags arrives with it', async () => {
    const earlier: Flag = { ...queued(1, attackerSafe, 0), kind: 'hacked_list' };
    const install = createStore<InstallFlags>({
      ...emptyInstallFlags,
      cursor: '1',
      flags: [earlier],
    });
    const flood = Array.from({ length: 600 }, (_, i) => queued(3 + i, attackerSafe, i + 1));
    await syncFlags({
      fetch: () =>
        Promise.resolve({
          ok: true,
          flags: [queued(2, victimSafe, 5), ...flood],
          pages: [],
          next: '602',
          watcherHead: [],
          simulation: [],
          restarted: false,
          complete: true,
        }),
      state: install,
      storage: null,
    });

    const result = matchPersona({
      cache: install.get(),
      alerts: { ...emptyAlerts, watermark: 1n },
      persona: emptyPersona,
      vaults: [{ chainId, safe: victimSafe, delay: victimDelay }],
      match: fakeMatcher,
      nowMs: 10_000,
    });

    const withdrawal = result.data.items.find((alert) => alert.kind === 'vault_withdrawal_queued');
    expect(withdrawal?.level).toBe('red');
  });
});
