import { padVaults } from './padding';
import {
  encodeAbiParameters,
  encodeFunctionData,
  encodeFunctionResult,
  type Address,
  type Hex,
  zeroAddress,
} from 'viem';

import { fakeReader } from '../../test/fakes/reader';
import type { ChainAccess, ReaderPair } from '../rpc/access';
import type { ChainReader } from '../rpc/reader';
import type { VaultCore } from './core';
import { delayAbi } from './delayAbi';
import {
  readSafeLists,
  storedCandidates,
  verifyRecoveryCandidate,
  withDecoyCandidates,
  type RecoveryDeps,
} from './recovery';
import { vaultReadSlots } from './types';
import { emptyPersona } from '../store/persona';
import { safeAbi, safeSentinel } from './safeAbi';

const owner = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const guardian = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const safe = '0x1111111111111111111111111111111111111111';
const delay = '0x2222222222222222222222222222222222222222';
const canceller = '0x3333333333333333333333333333333333333333';
const candidate = { chainId: 84532, safe } as const;

interface World {
  owners: readonly Address[];
  modules: readonly Address[];
  next?: Address;
  cooldown?: bigint;
  expiration?: bigint;
  /** Modules that are not a Delay and revert when asked for its settings. */
  reverting?: readonly Address[];
}

const word = (value: bigint): Hex => encodeAbiParameters([{ type: 'uint256' }], [value]);

function readerOf(world: World, overrides: Partial<ChainReader> = {}): ChainReader {
  const owners = encodeFunctionData({ abi: safeAbi, functionName: 'getOwners' });
  const modules = encodeFunctionData({
    abi: safeAbi,
    functionName: 'getModulesPaginated',
    args: [safeSentinel, 10n],
  });
  const cooldown = encodeFunctionData({ abi: delayAbi, functionName: 'txCooldown' });
  const expiration = encodeFunctionData({ abi: delayAbi, functionName: 'txExpiration' });
  return fakeReader('https://a.example', {
    head: () => Promise.resolve({ number: 10n, timestamp: 1n, baseFeePerGas: 1n }),
    code: () => Promise.resolve('0x6080'),
    call: (to, data) => {
      if (to === safe && data === owners) {
        return Promise.resolve(
          encodeFunctionResult({
            abi: safeAbi,
            functionName: 'getOwners',
            result: [...world.owners],
          }),
        );
      }
      if (to === safe && data === modules) {
        return Promise.resolve(
          encodeFunctionResult({
            abi: safeAbi,
            functionName: 'getModulesPaginated',
            result: [[...world.modules], world.next ?? safeSentinel],
          }),
        );
      }
      if (to !== delay || world.reverting?.includes(to) === true) {
        return Promise.reject(new Error('execution reverted'));
      }
      if (data === cooldown) return Promise.resolve(word(world.cooldown ?? 172_800n));
      if (data === expiration) return Promise.resolve(word(world.expiration ?? 604_800n));
      return Promise.reject(new Error(`unexpected call ${data}`));
    },
    ...overrides,
  });
}

function depsOf(
  readers: ReaderPair | null,
  verify: VaultCore['verify'] = () => ({ kind: 'protected' }),
): RecoveryDeps & {
  verify: jest.Mock<ReturnType<VaultCore['verify']>, Parameters<VaultCore['verify']>>;
} {
  const check = jest.fn(verify);
  const access: Pick<ChainAccess, 'signingPair'> = { signingPair: () => readers };
  return {
    access,
    vaultCore: { readCalls: () => [{ to: safe, data: null }], verify: check },
    chainFor: (id) => (id === 84532 ? ({ id } as never) : null),
    verify: check,
  };
}

const goodWorld: World = { owners: [guardian, owner], modules: [canceller, delay] };
const pairOf = (world: World): ReaderPair => [readerOf(world), readerOf(world)];

describe('verifyRecoveryCandidate', () => {
  it('builds the vault from what the chain says and lets the core confirm it', async () => {
    const deps = depsOf(pairOf(goodWorld));
    const result = await verifyRecoveryCandidate(deps, candidate, owner);
    expect(result).toEqual({
      kind: 'verified',
      safe,
      delay,
      canceller,
      owner,
      guardian,
      cooldownSecs: 172_800,
      evidence: expect.any(Array) as unknown,
    });
    expect(deps.verify).toHaveBeenCalledTimes(1);
    expect(deps.verify.mock.calls[0]?.[0]).toEqual({
      chainId: 84532,
      safe,
      delay,
      canceller,
      owner,
      guardian,
      cooldownSecs: 172_800,
      expirationSecs: 604_800,
    });
  });

  it('builds the vault with this account as the guardian when asked to restore a guardian', async () => {
    const deps = depsOf(pairOf(goodWorld));
    const result = await verifyRecoveryCandidate(deps, candidate, guardian, 'guardian');
    expect(result).toMatchObject({ kind: 'verified', owner, guardian, delay, canceller });
    expect(deps.verify.mock.calls[0]?.[0]).toEqual({
      chainId: 84532,
      safe,
      delay,
      canceller,
      owner,
      guardian,
      cooldownSecs: 172_800,
      expirationSecs: 604_800,
    });
  });

  it('is not a vault of a restored guardian when the account is not an owner', async () => {
    const deps = depsOf(pairOf({ ...goodWorld, owners: [owner, delay] }));
    expect(await verifyRecoveryCandidate(deps, candidate, guardian, 'guardian')).toEqual({
      kind: 'not-a-vault',
    });
    expect(deps.verify).not.toHaveBeenCalled();
  });

  it('finds the Delay whichever way the Safe lists its two modules', async () => {
    const deps = depsOf(pairOf({ ...goodWorld, modules: [delay, canceller] }));
    expect(await verifyRecoveryCandidate(deps, candidate, owner)).toMatchObject({
      kind: 'verified',
      delay,
    });
    expect(deps.verify.mock.calls[0]?.[0]).toMatchObject({ delay, canceller });
  });

  it('accepts the other cooldown the app offers', async () => {
    const deps = depsOf(pairOf({ ...goodWorld, cooldown: 86_400n }));
    expect((await verifyRecoveryCandidate(deps, candidate, owner)).kind).toBe('verified');
    expect(deps.verify.mock.calls[0]?.[0]).toMatchObject({ cooldownSecs: 86_400 });
  });

  it('never shows a vault the core rejected', async () => {
    const deps = depsOf(pairOf(goodWorld), () => ({ kind: 'mismatch', field: 'cancellerCode' }));
    expect(await verifyRecoveryCandidate(deps, candidate, owner)).toEqual({ kind: 'not-a-vault' });
  });

  it('says it could not check when the core cannot decide', async () => {
    const deps = depsOf(pairOf(goodWorld), () => ({ kind: 'error' }));
    expect(await verifyRecoveryCandidate(deps, candidate, owner)).toEqual({ kind: 'unreadable' });
  });

  it('is not a vault of this account when the account is not one of the two owners', async () => {
    const deps = depsOf(pairOf({ ...goodWorld, owners: [guardian, delay] }));
    expect(await verifyRecoveryCandidate(deps, candidate, owner)).toEqual({ kind: 'not-a-vault' });
    expect(deps.verify).not.toHaveBeenCalled();
  });

  it('compares owner addresses without regard to case', async () => {
    const deps = depsOf(pairOf(goodWorld));
    const lower = owner.toLowerCase() as Address;
    expect((await verifyRecoveryCandidate(deps, candidate, lower)).kind).toBe('verified');
  });

  it.each([
    ['three owners', { owners: [guardian, owner, delay], modules: [canceller, delay] }],
    ['one owner', { owners: [owner], modules: [canceller, delay] }],
    ['one module', { owners: [guardian, owner], modules: [delay] }],
    ['three modules', { owners: [guardian, owner], modules: [canceller, delay, safe] }],
    ['more modules than one page', { ...goodWorld, next: delay }],
  ] as const)('is not a vault with %s', async (_name, world) => {
    const deps = depsOf(pairOf(world));
    expect(await verifyRecoveryCandidate(deps, candidate, owner)).toEqual({ kind: 'not-a-vault' });
    expect(deps.verify).not.toHaveBeenCalled();
  });

  it('is not a vault when neither module answers like a Delay', async () => {
    const deps = depsOf(pairOf({ ...goodWorld, modules: [canceller, safe] }));
    expect(await verifyRecoveryCandidate(deps, candidate, owner)).toEqual({ kind: 'not-a-vault' });
  });

  it('is not a vault when both modules answer like a Delay', async () => {
    const answer = (reader: ChainReader): ChainReader => ({
      ...reader,
      call: (to, data) => (to === safe ? reader.call(to, data) : Promise.resolve(word(172_800n))),
    });
    const both = (): ReaderPair => [answer(readerOf(goodWorld)), answer(readerOf(goodWorld))];
    const deps = depsOf(both());
    expect(await verifyRecoveryCandidate(deps, candidate, owner)).toEqual({ kind: 'not-a-vault' });
  });

  it.each([
    ['no waiting time', { cooldown: 0n }],
    ['a waiting time the app does not offer', { cooldown: 3_600n }],
    ['another expiry', { expiration: 1n }],
    ['an expiry that never comes', { expiration: 0n }],
  ] as const)(
    'is not a vault with %s, whatever the core would compare it with',
    async (_n, change) => {
      const deps = depsOf(pairOf({ ...goodWorld, ...change }));
      expect(await verifyRecoveryCandidate(deps, candidate, owner)).toEqual({
        kind: 'not-a-vault',
      });
      expect(deps.verify).not.toHaveBeenCalled();
    },
  );

  it('is not a vault when the address has no Safe behind it', async () => {
    const eoa = (): ChainReader => ({
      ...readerOf(goodWorld),
      call: () => Promise.resolve('0x'),
    });
    const deps = depsOf([eoa(), eoa()]);
    expect(await verifyRecoveryCandidate(deps, candidate, owner)).toEqual({ kind: 'not-a-vault' });
  });

  it('fails closed when the two sources disagree about the owners', async () => {
    const other = readerOf({ ...goodWorld, owners: [guardian, delay] });
    const deps = depsOf([readerOf(goodWorld), other]);
    expect(await verifyRecoveryCandidate(deps, candidate, owner)).toEqual({ kind: 'unreadable' });
    expect(deps.verify).not.toHaveBeenCalled();
  });

  it('fails closed when the two sources disagree about the Delay settings', async () => {
    const other = readerOf({ ...goodWorld, cooldown: 86_400n });
    const deps = depsOf([readerOf(goodWorld), other]);
    expect(await verifyRecoveryCandidate(deps, candidate, owner)).toEqual({ kind: 'unreadable' });
    expect(deps.verify).not.toHaveBeenCalled();
  });

  it('fails closed when one source is unreachable, even though the other answers', async () => {
    const down: ChainReader = fakeReader('https://b.example');
    const deps = depsOf([readerOf(goodWorld), down]);
    expect(await verifyRecoveryCandidate(deps, candidate, owner)).toEqual({ kind: 'unreadable' });
  });

  it('does not take a dead endpoint for a module that is not a Delay', async () => {
    const dying = (): ChainReader => {
      const base = readerOf(goodWorld);
      return {
        ...base,
        head: () => Promise.reject(new Error('offline')),
        call: (to, data) =>
          to === safe ? base.call(to, data) : Promise.reject(new Error('offline')),
      };
    };
    const deps = depsOf([dying(), dying()]);
    expect(await verifyRecoveryCandidate(deps, candidate, owner)).toEqual({ kind: 'unreadable' });
  });

  // Both sources turning the same call away is no answer about the contract, so it must not read
  // as a revert and send a real vault home as "not a vault".
  it('is unreadable when a call is turned away for limits rather than reverted', async () => {
    const failures = [
      Object.assign(new Error('HTTP request failed.'), { status: 429 }),
      new Error('The request took too long to respond.'),
    ];
    const settings = encodeFunctionData({ abi: delayAbi, functionName: 'txCooldown' });
    const lists = encodeFunctionData({ abi: safeAbi, functionName: 'getOwners' });
    for (const failure of failures) {
      for (const refused of [lists, settings]) {
        const answering = readerOf(goodWorld);
        const busy = readerOf(goodWorld, {
          call: (to, data) =>
            data === refused ? Promise.reject(failure) : answering.call(to, data),
        });
        expect(await verifyRecoveryCandidate(depsOf([busy, busy]), candidate, owner)).toEqual({
          kind: 'unreadable',
        });
      }
    }
  });

  it('is unreadable without two sources, and not a vault on a chain it has no pins for', async () => {
    expect(await verifyRecoveryCandidate(depsOf(null), candidate, owner)).toEqual({
      kind: 'unreadable',
    });
    expect(
      await verifyRecoveryCandidate(depsOf(pairOf(goodWorld)), { chainId: 5, safe }, owner),
    ).toEqual({ kind: 'not-a-vault' });
  });
});

describe('the reads a candidate costs', () => {
  // Method and selector only: what an observer of the endpoint can count, not the address asked.
  function logged(world: World, log: string[]): ReaderPair {
    const wrap = (): ChainReader => {
      const base = readerOf(world);
      return {
        ...base,
        head: () => {
          log.push('head');
          return base.head();
        },
        code: (to) => {
          log.push('code');
          return base.code(to);
        },
        call: (to, data) => {
          log.push(`call:${data.slice(0, 10)}`);
          return base.call(to, data);
        },
      };
    };
    return [wrap(), wrap()];
  }
  const nothingThere = (log: string[]): ReaderPair => {
    const wrap = (): ChainReader => ({
      ...readerOf(goodWorld),
      head: () => {
        log.push('head');
        return Promise.resolve({ number: 10n, timestamp: 1n, baseFeePerGas: 1n });
      },
      code: () => {
        log.push('code');
        return Promise.resolve('0x');
      },
      call: (_to, data) => {
        log.push(`call:${data.slice(0, 10)}`);
        return Promise.resolve('0x');
      },
    });
    return [wrap(), wrap()];
  };

  it('is the same for a real vault and for an address with nothing behind it', async () => {
    const real: string[] = [];
    const empty: string[] = [];
    const found = await verifyRecoveryCandidate(depsOf(logged(goodWorld, real)), candidate, owner);
    const none = await verifyRecoveryCandidate(
      depsOf(nothingThere(empty)),
      { chainId: 84532, safe: zeroAddress },
      owner,
    );
    expect(found.kind).toBe('verified');
    expect(none).toEqual({ kind: 'not-a-vault' });
    expect(empty.length).toBeGreaterThan(0);
    expect([...empty].sort()).toEqual([...real].sort());
  });

  it('is the same for a Safe that is not a Vigil vault', async () => {
    const real: string[] = [];
    const other: string[] = [];
    await verifyRecoveryCandidate(depsOf(logged(goodWorld, real)), candidate, owner);
    const result = await verifyRecoveryCandidate(
      depsOf(logged({ ...goodWorld, owners: [guardian, delay] }, other)),
      candidate,
      owner,
    );
    expect(result).toEqual({ kind: 'not-a-vault' });
    expect([...other].sort()).toEqual([...real].sort());
  });
});

describe('a planted Safe', () => {
  const planted = '0x4444444444444444444444444444444444444444';

  it('passes the chain check with its own guardian, which the owner must still confirm', async () => {
    // A Safe the attacker deployed: the restored account is an owner next to the attacker's key.
    const deps = depsOf(pairOf({ ...goodWorld, owners: [planted, owner] }));
    const result = await verifyRecoveryCandidate(deps, candidate, owner);
    expect(result).toMatchObject({ kind: 'verified', guardian: planted });
  });
});

describe('storedCandidates', () => {
  const record = (at: Address, chainId = 84532) =>
    ({
      config: { chainId, safe: at, delay, canceller, owner, guardian },
    }) as never;

  it('lists nothing for a persona with no vault', () => {
    expect(storedCandidates(emptyPersona)).toEqual([]);
  });

  it('lists each vault once, whether it is kept or still pending', () => {
    const persona = {
      ...emptyPersona,
      vaults: [record(safe)],
      pendingVaults: [record(safe), record(delay)],
    };
    expect(storedCandidates(persona)).toEqual([
      { chainId: 84532, safe },
      { chainId: 84532, safe: delay },
    ]);
  });
});

describe('withDecoyCandidates', () => {
  it.each([0, 1, vaultReadSlots, vaultReadSlots + 2])('checks the same count for %i real', (n) => {
    const real = Array.from({ length: n }, () => ({ chainId: 1, safe }) as const);
    const { checked, real: kept } = withDecoyCandidates(real, 84532);
    expect(checked).toHaveLength(vaultReadSlots);
    expect(kept).toBe(Math.min(n, vaultReadSlots));
  });

  it('puts decoys on the vault network at the pad vaults', () => {
    const { checked } = withDecoyCandidates([], 84532);
    expect(
      checked.every(
        (entry) =>
          entry.chainId === 84532 && padVaults(84532).some((pad) => pad.safe === entry.safe),
      ),
    ).toBe(true);
  });
});

describe('readSafeLists', () => {
  it('returns the owners and modules in the order the Safe lists them when both sources agree', async () => {
    await expect(readSafeLists(pairOf(goodWorld), safe)).resolves.toEqual({
      owners: [guardian, owner],
      modules: [canceller, delay],
    });
  });

  it('gives nothing when the sources disagree, so a stale read cannot be built on', async () => {
    const stale: World = { ...goodWorld, owners: [owner, guardian] };
    await expect(readSafeLists([readerOf(goodWorld), readerOf(stale)], safe)).resolves.toBeNull();
  });

  it('gives nothing when a source is down or the lists are not a Safe list', async () => {
    const down = readerOf(goodWorld, { call: () => Promise.reject(new Error('down')) });
    await expect(readSafeLists([readerOf(goodWorld), down], safe)).resolves.toBeNull();
    const long: World = { ...goodWorld, next: delay };
    await expect(readSafeLists(pairOf(long), safe)).resolves.toBeNull();
  });
});
