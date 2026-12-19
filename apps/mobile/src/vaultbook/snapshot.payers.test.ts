import type { BookPairing, BookVault } from '../../modules/signer';
import {
  adapterDeps,
  adapterReader,
  bookOf,
  guardianKey,
  ownerKey,
  pairingOf,
  vaultOf,
} from '../../test/fakes/adapter';
import { walletIdOf } from '../../test/fakes/wallets';
import { loadQueue } from '../vaults/queue';
import { createSnapshotter } from './snapshot';

jest.mock('../vaults/queue', () => ({
  ...jest.requireActual<object>('../vaults/queue'),
  loadQueue: jest.fn(() =>
    Promise.resolve({
      kind: 'ok',
      state: { txNonce: 0n, queueNonce: 0n, cooldown: 0n, expiration: 0n, headTimestamp: 0n },
      items: [],
      source: 'chain',
      serverIgnored: false,
      truncated: false,
      closed: [],
      historyComplete: true,
    }),
  ),
}));

const address = (n: number): string => `0x${n.toString(16).padStart(40, '0')}`;
const pairingId = (n: number): string => n.toString(16).padStart(2, '0').repeat(32);

jest.mock('../vaults/padding', () => ({
  ...jest.requireActual<object>('../vaults/padding'),
  padVaults: () =>
    Array.from({ length: 12 }, (_, at) => ({
      chainId: 84532,
      safe: `0x${(0x9000 + at).toString(16).padStart(40, '0')}`,
      delay: `0x${(0x9100 + at).toString(16).padStart(40, '0')}`,
    })),
}));

/** `count` vaults: up to four owned, the rest guarded. */
function persona(count: number): { pairings: BookPairing[]; vaults: BookVault[] } {
  const pairings: BookPairing[] = [];
  const vaults: BookVault[] = [];
  for (let at = 0; at < count; at += 1) {
    const owner = at < 4;
    const id = pairingId(at + 1);
    pairings.push(
      pairingOf(
        owner
          ? { id, key: { kind: 'account', index: at + 1, walletId: walletIdOf(at + 1) } }
          : {
              id,
              role: 'guardian',
              key: { kind: 'guardian', address: address(0x500 + at), index: at },
              own: address(0x500 + at),
            },
      ),
    );
    vaults.push(
      vaultOf({
        pairingId: id,
        role: owner ? 'owner' : 'guardian',
        vault: {
          chainId: '84532',
          safe: address(0x100 + at),
          delay: address(0x200 + at),
          canceller: address(0x300 + at),
          guardian: owner ? guardianKey : address(0x500 + at),
          owner: owner ? address(0x400 + at) : ownerKey,
        },
      }),
    );
  }
  return { pairings, vaults };
}

/** The plan the core builds: real slots first in each group, pads after, twelve in all. */
function planFor(vaults: BookVault[]) {
  const owned = vaults.filter((vault) => vault.role === 'owner');
  const guarded = vaults.filter((vault) => vault.role === 'guardian');
  const slot = (safe: string, real: boolean) => ({
    chainId: '84532',
    safe,
    delay: safe,
    real,
  });
  let pad = 0;
  const nextPad = () => address(0x9000 + pad++);
  return {
    status: 'ok' as const,
    slots: [
      ...owned.map((vault) => slot(vault.vault.safe, true)),
      ...Array.from({ length: 4 - owned.length }, () => slot(nextPad(), false)),
      ...guarded.map((vault) => slot(vault.vault.safe, true)),
      ...Array.from({ length: 8 - guarded.length }, () => slot(nextPad(), false)),
    ],
    reserves: [
      ...guarded.map((vault) => vault.vault.guardian),
      ...Array.from({ length: 8 - guarded.length }, () => address(0xa000 + pad++)),
    ],
  };
}

async function balanceCalls(count: number, withPlan: boolean): Promise<number> {
  const { pairings, vaults } = persona(count);
  let calls = 0;
  const reader = (url: string) =>
    adapterReader(url, {
      balance: () => {
        calls += 1;
        return Promise.resolve(10n ** 18n);
      },
    });
  const deps = adapterDeps({
    book: bookOf(pairings, vaults),
    readers: [reader('a'), reader('b')],
    vault: {
      bookSlotPlan: () =>
        Promise.resolve(
          withPlan ? planFor(vaults) : { status: 'failed' as const, reason: 'locked' as const },
        ),
    },
  });
  jest.mocked(loadQueue).mockClear();
  await createSnapshotter(deps).snapshot();
  // Queue reads and balance reads together: both must look the same whatever the vault count.
  return calls + jest.mocked(loadQueue).mock.calls.length * 1000;
}

describe('payer balance reads', () => {
  it('ask for the same balances whatever the vault count', async () => {
    const counts = await Promise.all([0, 4, 5, 12].map((count) => balanceCalls(count, true)));
    expect(counts[0]).toBeGreaterThan(0);
    expect(new Set(counts).size).toBe(1);
  });

  it('ask for the same balances when the slot plan is not available', async () => {
    const counts = await Promise.all([0, 4, 5, 12].map((count) => balanceCalls(count, false)));
    expect(counts[0]).toBeGreaterThan(0);
    expect(new Set(counts).size).toBe(1);
  });
});

describe('read lane', () => {
  it('reads the slots and payers on the background lane, so a send is never queued behind them', async () => {
    const { pairings, vaults } = persona(2);
    const deps = adapterDeps({ book: bookOf(pairings, vaults) });
    const lanes: (string | undefined)[] = [];
    const signingPair = deps.access.signingPair.bind(deps.access);
    jest.spyOn(deps.access, 'signingPair').mockImplementation((chain, lane) => {
      lanes.push(lane);
      return signingPair(chain, lane);
    });
    await createSnapshotter(deps).snapshot();
    expect(lanes).toContain('background');
    expect(lanes.filter((lane) => lane === 'background').length).toBeGreaterThanOrEqual(2);
  });
});
