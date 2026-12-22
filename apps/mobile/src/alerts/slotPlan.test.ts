import { encodeAbiParameters, type Hex } from 'viem';

import { answerBatches, fakeReader } from '../../test/fakes/reader';
import { accessWith, unavailableVaultCore } from '../../test/fakes/services';
import type { Send, SignedRequest } from '../api/signedRequest';
import { chainById } from '../chains/chains';
import { watchVault } from '../push/registration';
import { vaultSlots } from '../vaults/padding';
import { vaultReadSlots } from '../vaults/types';
import { findCreationBlock } from '../vaults/creationBlock';
import { requestVaultQueue } from '../vaults/serverQueue';
import { readSlots, recordFor } from '../vaults/slots';
import { runVaultSlotPlan, withCreationBlocks } from './slotPlan';
import { rescanVaults } from './vaultRescan';
import type { WatchedVault } from './types';

const chain = chainById(84532);
const word = (value: bigint): Hex => encodeAbiParameters([{ type: 'uint256' }], [value]);

const vaultAt = (index: number): WatchedVault => ({
  chainId: 84532,
  safe: `0x${index.toString(16).padStart(40, '7')}`,
  delay: `0x${index.toString(16).padStart(40, '6')}`,
});

/** One run of the plan, with everything that left the phone written down. */
async function run(count: number, kind: 'wallet' | 'guardian') {
  const requests: string[] = [];
  const reads: string[] = [];
  const send: Send = (request: SignedRequest) => {
    requests.push(`${request.method} ${request.path} ${String(request.body?.length ?? 0)}`);
    return Promise.resolve({ ok: false, reason: 'unavailable' });
  };
  const reader = (url: string) =>
    fakeReader(url, {
      head: () => {
        reads.push('head');
        return Promise.resolve({ number: 100n, timestamp: 1n, baseFeePerGas: 1n });
      },
      call: answerBatches(
        (_to, data) => {
          reads.push(`call ${data.slice(0, 10)}`);
          return Promise.resolve(word(5n));
        },
        () => 1n,
      ),
      balance: () => {
        reads.push('balance');
        return Promise.resolve(0n);
      },
      codeAt: (_address, at) => {
        reads.push('codeAt');
        return Promise.resolve(at >= 60n ? '0x6001' : '0x');
      },
      priorityFee: () => {
        reads.push('priorityFee');
        return Promise.resolve(1n);
      },
    });
  const access = accessWith([reader('a'), reader('b')]);
  // A guardian install lists the vaults it is paired to where a wallet lists its own; the slots do not care.
  const vaults = Array.from({ length: count }, (_, index) => vaultAt(index + 1));
  const pair = access.signingPair(chain);
  if (pair === null) throw new Error('fixture has no readers');
  let steps = 0;
  await runVaultSlotPlan({
    slots: vaultSlots(vaults, 84532),
    watches: [],
    watch: (vault) => {
      steps += 1;
      return watchVault(send, vault);
    },
    nowMs: 1,
    random: () => 0.5,
    findBlock: async (vault) => {
      steps += 1;
      const found = await findCreationBlock(pair, vault.safe);
      return found;
    },
    rescan: async () => {
      steps += 1;
      await rescanVaults({ slots: vaultSlots(vaults, 84532), chains: [chain], access });
    },
    prefetch: async () => {
      steps += 1;
      await readSlots(
        {
          pair,
          core: unavailableVaultCore,
          vaultQueue: (query) => {
            steps += 1;
            return requestVaultQueue(send, query);
          },
        },
        pair,
        84532,
        vaults.map(recordFor),
        () => 0.5,
      );
    },
  });
  return { requests: [...requests].sort(), reads: [...reads].sort(), steps, kind };
}

describe('the vault slot plan', () => {
  it('sends a request for every slot to the server and reads every slot, in every persona', async () => {
    const one = await run(1, 'wallet');
    expect(one.requests.filter((line) => line.includes('/v1/vaults/watch'))).toHaveLength(
      vaultReadSlots,
    );
    expect(one.requests.filter((line) => line.includes('/v1/vaults/queue'))).toHaveLength(
      vaultReadSlots,
    );
    expect(one.reads.length).toBeGreaterThan(0);
  });

  it.each([
    [1, 'wallet'],
    [4, 'wallet'],
    [0, 'guardian'],
    [1, 'guardian'],
    [4, 'guardian'],
  ] as const)(
    'sends and reads exactly what a persona with no vault does, for %i vaults on a %s install',
    async (count, kind) => {
      const none = await run(0, 'wallet');
      const other = await run(count, kind);
      expect(other.requests).toEqual(none.requests);
      expect(other.reads).toEqual(none.reads);
      expect(other.steps).toBe(none.steps);
    },
  );

  it('finds the creation block of each slot once, real and pad alike, and keeps it in the same place', async () => {
    const searched: string[] = [];
    const base = {
      slots: vaultSlots([vaultAt(1)], 84532),
      nowMs: 1,
      random: () => 0.5,
      watch: () => Promise.resolve({ ok: true } as const),
      findBlock: (vault: WatchedVault) => {
        searched.push(vault.safe);
        return Promise.resolve(60n);
      },
      rescan: () => Promise.resolve(),
      prefetch: () => Promise.resolve(),
    };
    const first = await runVaultSlotPlan({ ...base, watches: [] });
    expect(searched).toHaveLength(vaultReadSlots);
    expect(first).toHaveLength(vaultReadSlots);
    expect(first.every((entry) => entry.creationBlock === '60')).toBe(true);
    await runVaultSlotPlan({ ...base, watches: first });
    expect(searched).toHaveLength(vaultReadSlots);
  });

  it('searches again for a slot where nothing was found, and registers each slot at the same point', async () => {
    const watched: string[] = [];
    const next = await runVaultSlotPlan({
      slots: vaultSlots([], 84532),
      nowMs: 1,
      random: () => 0.5,
      watches: [],
      watch: (vault) => {
        watched.push(vault.safe);
        return Promise.resolve({ ok: true });
      },
      findBlock: () => Promise.resolve(null),
      rescan: () => Promise.resolve(),
      prefetch: () => Promise.resolve(),
    });
    expect(watched).toHaveLength(vaultReadSlots);
    expect(next.every((entry) => entry.creationBlock === '0')).toBe(true);
  });
});

describe('the creation block a slot found', () => {
  const vault = vaultAt(1);
  const found = { key: `84532|${vault.safe.toLowerCase()}`, nextAtMs: 0, creationBlock: '95' };

  it('reaches a vault record that was stored after the block was found', () => {
    const records = [recordFor(vault)];
    expect(withCreationBlocks(records, [found])[0]?.createdBlock).toBe(95n);
  });

  it('leaves a known block alone and returns the same list when nothing changes', () => {
    const records = [{ ...recordFor(vault), createdBlock: 7n }];
    expect(withCreationBlocks(records, [found])).toBe(records);
    const unknown = [recordFor(vault)];
    expect(withCreationBlocks(unknown, [{ ...found, creationBlock: '0' }])).toBe(unknown);
  });

  it.each(['-1', 'abc', '', '07'])('treats a stored %j as unknown', (stored) => {
    const unknown = [recordFor(vault)];
    expect(withCreationBlocks(unknown, [{ ...found, creationBlock: stored }])).toBe(unknown);
  });
});
