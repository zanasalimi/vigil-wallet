import type { Address, Hex } from 'viem';

import { walletIdOf } from '../../test/fakes/wallets';
import { fakeReader } from '../../test/fakes/reader';
import { accessWith } from '../../test/fakes/services';
import { supportedChains } from '../chains/chains';
import type { ChainReader } from '../rpc/reader';
import type { VaultSigner } from '../signing/native';
import type { VaultCore } from './core';
import { checkDeployed, checkSetup, startSetup, type SetupDeps } from './setup';
import type { VaultConfig } from './types';

const baseSepolia = supportedChains.find((chain) => chain.id === 84532);
if (baseSepolia === undefined) throw new Error('fixture chain missing');

const owner: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const guardian: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const salt: Hex = `0x${'07'.repeat(32)}`;
const config: VaultConfig = {
  chainId: 84532,
  safe: '0x1111111111111111111111111111111111111111',
  delay: '0x2222222222222222222222222222222222222222',
  canceller: '0x3333333333333333333333333333333333333333',
  owner,
  guardian,
  cooldownSecs: 86_400,
  expirationSecs: 604_800,
};
const reserve = 500_000_000_000_000n;
const rawTransaction: Hex = '0x02aa';

function reader(overrides: Partial<ChainReader> = {}): ChainReader {
  return fakeReader('https://a.example', {
    head: () => Promise.resolve({ number: 100n, timestamp: 1_000n, baseFeePerGas: 1_000n }),
    priorityFee: () => Promise.resolve(10n),
    transactionCount: () => Promise.resolve(3),
    balance: () => Promise.resolve(10n ** 17n),
    broadcast: () => Promise.resolve('0x01'),
    ...overrides,
  });
}

function core(overrides: Partial<VaultCore> = {}): VaultCore {
  return {
    plan: () => ({ ok: true, config, gasReserve: reserve, gasLimit: 1_500_000n }),
    readCalls: () => [],
    verify: () => ({ kind: 'protected' }),
    queueCall: () => null,
    executeCall: () => null,
    skipExpiredCall: () => null,
    itemHash: () => null,
    cancelCall: () => null,
    execCall: () => null,
    replaceGuardianMatching: () => null,
    guardianGasFloor: () => null,
    movedVault: () => null,
    movedConfig: () => null,
    ...overrides,
  };
}

interface Harness {
  deps: SetupDeps;
  created: Parameters<VaultSigner['createVault']>[0][];
}

function harness(options: {
  readers?: readonly ChainReader[];
  core?: VaultCore;
  outcome?: Awaited<ReturnType<VaultSigner['createVault']>>;
}): Harness {
  const created: Harness['created'] = [];
  return {
    created,
    deps: {
      access: accessWith(options.readers ?? [reader(), reader()]),
      vaultCore: options.core ?? core(),
      signer: {
        signSafeTx: () => Promise.resolve({ kind: 'unavailable' }),
        signReplaceGuardian: () => Promise.resolve({ kind: 'unavailable' }),
        createVault: (request) => {
          created.push(request);
          return Promise.resolve(options.outcome ?? { kind: 'signed', rawTransaction });
        },
      },
      randomSalt: () => salt,
    },
  };
}

const input = {
  chain: baseSepolia,
  owner,
  walletId: walletIdOf(0),
  guardian,
  cooldownHours: 24 as const,
};

describe('startSetup', () => {
  it.each([
    ['nonce', { transactionCount: () => Promise.resolve(9) }],
    ['tip', { priorityFee: () => Promise.resolve(0n) }],
  ])('signs nothing while the sources disagree on the %s', async (_name, odd) => {
    const { deps, created } = harness({ readers: [reader(odd), reader()] });
    expect(await startSetup(deps, input)).toEqual({ kind: 'sources-disagree' });
    expect(created).toEqual([]);
  });

  it('signs the plan with the chain nonce and fees, then broadcasts it', async () => {
    const sent: Hex[] = [];
    const live = reader({
      broadcast: (raw) => {
        sent.push(raw);
        return Promise.resolve('0x01');
      },
    });
    const { deps, created } = harness({ readers: [live, reader()] });
    const result = await startSetup(deps, input);
    expect(result.kind).toBe('sent');
    expect(created).toEqual([
      {
        walletId: input.walletId,
        chainId: 84532,
        owner,
        guardian,
        cooldownSecs: 86_400,
        salt,
        nonce: 3,
        maxFeePerGas: 2n * 1_000n + 10n,
        maxPriorityFeePerGas: 10n,
        gasReserve: reserve,
      },
    ]);
    expect(sent).toEqual([rawTransaction]);
  });

  it('tells the caller the plan is signed before anything is broadcast', async () => {
    const order: string[] = [];
    const live = reader({
      broadcast: () => {
        order.push('broadcast');
        return Promise.resolve('0x01');
      },
    });
    const { deps } = harness({ readers: [live, live] });
    await startSetup(deps, input, {
      onSigned: (planned) => {
        order.push(planned.safe);
      },
    });
    expect(order[0]).toBe(config.safe);
    expect(order).toContain('broadcast');
    expect(order.indexOf('broadcast')).toBeGreaterThan(0);
  });

  it('does not report a plan that was never signed', async () => {
    const onSigned = jest.fn();
    const { deps } = harness({ outcome: { kind: 'cancelled' } });
    await startSetup(deps, input, { onSigned });
    expect(onSigned).not.toHaveBeenCalled();
  });

  it('uses the salt the guardian already joined with instead of making a new one', async () => {
    const agreed: Hex = `0x${'cd'.repeat(32)}`;
    const { deps, created } = harness({});
    await startSetup(deps, { ...input, salt: agreed });
    expect(created[0]?.salt).toBe(agreed);
  });

  it('refuses a chain other than Base Sepolia before anything is read', async () => {
    const other = supportedChains.find((chain) => chain.id === 11155111);
    if (other === undefined) throw new Error('fixture chain missing');
    const { deps, created } = harness({
      core: core({ plan: () => ({ ok: false, reason: 'unsupported-chain' }) }),
    });
    expect(await startSetup(deps, { ...input, chain: other })).toEqual({
      kind: 'refused',
      reason: 'unsupported-chain',
    });
    expect(created).toEqual([]);
  });

  it('reports the exact shortfall when the balance cannot cover the reserve and the fee', async () => {
    const poor = reader({ balance: () => Promise.resolve(reserve) });
    const { deps, created } = harness({ readers: [poor, poor] });
    const result = await startSetup(deps, input);
    expect(result).toEqual({ kind: 'short-of-funds', shortfall: 1_500_000n * 2_010n });
    expect(created).toEqual([]);
  });

  it('is unreachable when the two sources cannot be read', async () => {
    const down = fakeReader('https://down.example');
    const { deps } = harness({ readers: [down, down] });
    expect(await startSetup(deps, input)).toEqual({ kind: 'unreachable' });
  });

  it('passes a cancelled or blocked sheet through without broadcasting', async () => {
    const live = reader({ broadcast: () => Promise.reject(new Error('must not send')) });
    const { deps } = harness({ readers: [live, live], outcome: { kind: 'cancelled' } });
    expect(await startSetup(deps, input)).toEqual({ kind: 'cancelled' });
    const blocked = harness({
      readers: [live, live],
      outcome: { kind: 'blocked', reasons: ['vault_guardian_unfunded'] },
    });
    expect(await startSetup(blocked.deps, input)).toEqual({
      kind: 'blocked',
      reasons: ['vault_guardian_unfunded'],
    });
  });

  it('says so when no node accepted the signed transaction', async () => {
    const failing = reader({ broadcast: () => Promise.reject(new Error('timeout')) });
    const { deps } = harness({ readers: [failing, failing] });
    expect(await startSetup(deps, input)).toEqual({
      kind: 'broadcast-failed',
      reason: 'unreachable',
    });
  });
});

describe('checkSetup', () => {
  const hash: Hex = '0x01';

  it('is pending until a receipt exists', async () => {
    const waiting = reader({ receipt: () => Promise.resolve(null) });
    const { deps } = harness({ readers: [waiting, waiting] });
    expect(await checkSetup(deps, config, hash)).toEqual({ kind: 'pending' });
  });

  it('is reverted when the transaction failed', async () => {
    const failed = reader({
      receipt: () => Promise.resolve({ status: 'reverted', blockNumber: 9n, feePaid: 1n }),
    });
    const { deps } = harness({ readers: [failed, failed] });
    expect(await checkSetup(deps, config, hash)).toEqual({ kind: 'reverted' });
  });

  it('is protected only when the core accepts what the chain holds', async () => {
    const mined = reader({
      receipt: () => Promise.resolve({ status: 'success', blockNumber: 9n, feePaid: 1n }),
    });
    const { deps } = harness({ readers: [mined, mined] });
    expect(await checkSetup(deps, config, hash)).toEqual({
      kind: 'verified',
      check: { kind: 'protected', evidence: expect.any(Array) as unknown },
      createdBlock: 9n,
    });
  });

  it('shows the mismatch the core found instead of calling the vault protected', async () => {
    const mined = reader({
      receipt: () => Promise.resolve({ status: 'success', blockNumber: 9n, feePaid: 1n }),
    });
    const { deps } = harness({
      readers: [mined, mined],
      core: core({ verify: () => ({ kind: 'mismatch', field: 'delayCooldown' }) }),
    });
    expect(await checkSetup(deps, config, hash)).toEqual({
      kind: 'verified',
      check: { kind: 'mismatch', field: 'delayCooldown' },
      createdBlock: 9n,
    });
  });

  it('keeps waiting when only one source has the receipt', async () => {
    const mined = reader({
      receipt: () => Promise.resolve({ status: 'success', blockNumber: 9n, feePaid: 1n }),
    });
    const waiting = reader({ receipt: () => Promise.resolve(null) });
    const { deps } = harness({ readers: [mined, waiting] });
    expect(await checkSetup(deps, config, hash)).toEqual({ kind: 'pending' });
  });
});

describe('checkDeployed', () => {
  const codeAt = (created: bigint) =>
    reader({ codeAt: (_address, block) => Promise.resolve(block >= created ? '0x6001' : '0x') });

  it('is pending while the Safe is not on the chain, whatever the hash', async () => {
    const { deps } = harness({
      core: core({ verify: () => ({ kind: 'mismatch', field: 'notDeployed' }) }),
    });
    expect(await checkDeployed(deps, config)).toEqual({ kind: 'pending' });
  });

  it('is pending when the chain cannot be read', async () => {
    const down = fakeReader('https://down.example');
    const { deps } = harness({
      readers: [down, down],
      core: core({ readCalls: () => [{ to: config.safe, data: null }] }),
    });
    // The reads are tried again a few seconds apart before the chain counts as unreadable.
    jest.useFakeTimers();
    try {
      const result = checkDeployed(deps, config);
      await jest.advanceTimersByTimeAsync(60_000);
      expect(await result).toEqual({ kind: 'pending' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('is protected only from the core, and records the block the Safe appeared in', async () => {
    const { deps } = harness({ readers: [codeAt(40n), codeAt(40n)] });
    expect(await checkDeployed(deps, config)).toEqual({
      kind: 'verified',
      check: { kind: 'protected', evidence: expect.any(Array) as unknown },
      createdBlock: 40n,
    });
  });

  it('falls back to block 0 when the creation block cannot be found', async () => {
    const { deps } = harness({});
    expect(await checkDeployed(deps, config)).toEqual({
      kind: 'verified',
      check: { kind: 'protected', evidence: expect.any(Array) as unknown },
      createdBlock: 0n,
    });
  });

  it('shows a mismatch other than not deployed instead of waiting', async () => {
    const { deps } = harness({
      core: core({ verify: () => ({ kind: 'mismatch', field: 'owners' }) }),
    });
    expect(await checkDeployed(deps, config)).toEqual({
      kind: 'verified',
      check: { kind: 'mismatch', field: 'owners' },
      createdBlock: 0n,
    });
  });
});
