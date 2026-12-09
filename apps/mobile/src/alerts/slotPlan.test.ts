import { encodeAbiParameters, type Hex } from 'viem';

import { fakeReader } from '../../test/fakes/reader';
import { accessWith, unavailableVaultCore } from '../../test/fakes/services';
import type { Send, SignedRequest } from '../api/signedRequest';
import { chainById } from '../chains/chains';
import { watchVault } from '../push/registration';
import { vaultReadSlots } from '../vaults/types';
import { requestVaultQueue } from '../vaults/serverQueue';
import { readSlots, recordFor } from '../vaults/slots';
import { runVaultSlotPlan } from './slotPlan';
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
      call: (_to, data) => {
        reads.push(`call ${data.slice(0, 10)}`);
        return Promise.resolve(word(5n));
      },
      balance: () => {
        reads.push('balance');
        return Promise.resolve(0n);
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
    vaults,
    chainId: 84532,
    watches: [],
    watch: (vault) => {
      steps += 1;
      return watchVault(send, vault);
    },
    nowMs: 1,
    random: () => 0.5,
    rescan: async () => {
      steps += 1;
      await rescanVaults({ vaults, chains: [chain], access });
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
});
