import type { Address, Hex } from 'viem';

import { walletIdOf } from '../../test/fakes/wallets';
import { fakeReader } from '../../test/fakes/reader';
import { fakeSigner } from '../../test/fakes/signer';
import { accessWith } from '../../test/fakes/services';
import { supportedChains } from '../chains/chains';
import type { ChainReader } from '../rpc/reader';
import type { VaultCore } from './core';
import {
  sendGuardianCancel,
  sendTopUp,
  sendVaultOperation,
  type OperationDeps,
} from './operations';
import type { BuiltCall, ItemFields, VaultConfig } from './types';

const owner: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const guardian: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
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
const item: ItemFields = {
  to: '0x4444444444444444444444444444444444444444',
  value: 5n,
  data: '0x',
  operation: 0,
};
const built: BuiltCall = { to: config.delay, data: '0xabcdef', value: 0n };
const chain = supportedChains.find((entry) => entry.id === 84532);
if (chain === undefined) throw new Error('fixture chain missing');

function reader(overrides: Partial<ChainReader> = {}): ChainReader {
  return fakeReader('https://a.example', {
    head: () => Promise.resolve({ number: 100n, timestamp: 1_000n, baseFeePerGas: 1_000n }),
    priorityFee: () => Promise.resolve(10n),
    transactionCount: () => Promise.resolve(4),
    balance: () => Promise.resolve(10n ** 17n),
    estimateGas: () => Promise.resolve(100_000n),
    l1Fee: () => Promise.resolve(1n),
    broadcast: () => Promise.resolve('0x01'),
    feeHistory: () => Promise.resolve({ nextBaseFee: 1_000n, tips: [10n, 10n] }),
    ...overrides,
  });
}

function core(overrides: Partial<VaultCore> = {}): VaultCore {
  return {
    plan: () => ({ ok: false, reason: 'internal' }),
    readCalls: () => [],
    verify: () => ({ kind: 'error' }),
    queueCall: () => built,
    executeCall: () => built,
    skipExpiredCall: () => built,
    itemHash: () => ('0x' + 'ab'.repeat(32)) as Hex,
    cancelCall: () => built,
    execCall: () => built,
    replaceGuardianMatching: () => null,
    guardianGasFloor: () => null,
    movedVault: () => null,
    movedConfig: () => null,
    ...overrides,
  };
}

function deps(options: {
  core?: VaultCore;
  readers?: readonly ChainReader[];
  outcome?: Parameters<typeof fakeSigner>[0];
}): OperationDeps & { requests: ReturnType<typeof fakeSigner>['requests'] } {
  const signer = fakeSigner(options.outcome ?? { kind: 'signed', rawTransaction: '0x02aa' });
  return {
    access: accessWith(options.readers ?? [reader(), reader()]),
    vaultCore: options.core ?? core(),
    signer,
    sleep: () => Promise.resolve(),
    requests: signer.requests,
  };
}

const base = { chain, config, walletId: walletIdOf(0) };

describe('sendVaultOperation', () => {
  it('sends the core-built queue call to the delay module and returns the item hash', async () => {
    const d = deps({});
    const result = await sendVaultOperation(d, { ...base, operation: { kind: 'queue', item } });
    expect(result.kind).toBe('sent');
    if (result.kind === 'sent') expect(result.itemHash).toBe('0x' + 'ab'.repeat(32));
    expect(d.requests).toHaveLength(1);
  });

  it('is unavailable when the core refuses to build the call', async () => {
    const d = deps({ core: core({ queueCall: () => null }) });
    expect(await sendVaultOperation(d, { ...base, operation: { kind: 'queue', item } })).toEqual({
      kind: 'unavailable',
    });
    expect(d.requests).toEqual([]);
  });

  it('builds the execute and clear-expired calls from the core too', async () => {
    const calls: string[] = [];
    const d = deps({
      core: core({
        executeCall: () => {
          calls.push('execute');
          return built;
        },
        skipExpiredCall: () => {
          calls.push('skip');
          return built;
        },
      }),
    });
    await sendVaultOperation(d, { ...base, operation: { kind: 'execute', item } });
    await sendVaultOperation(d, { ...base, operation: { kind: 'clear-expired' } });
    expect(calls).toEqual(['execute', 'skip']);
  });

  it('stops with the shortfall when the owner cannot pay the fee', async () => {
    const poor = reader({ balance: () => Promise.resolve(1n) });
    const d = deps({ readers: [poor, poor] });
    const result = await sendVaultOperation(d, { ...base, operation: { kind: 'queue', item } });
    expect(result.kind).toBe('short-of-fee');
  });

  it('passes a cancelled sheet through and broadcasts nothing', async () => {
    const live = reader({ broadcast: () => Promise.reject(new Error('must not send')) });
    const d = deps({ readers: [live, live], outcome: { kind: 'cancelled' } });
    expect(await sendVaultOperation(d, { ...base, operation: { kind: 'queue', item } })).toEqual({
      kind: 'cancelled',
    });
  });

  it('reports a transaction that would fail rather than sending it', async () => {
    const failing = reader({ estimateGas: () => Promise.reject(new Error('execution reverted')) });
    const d = deps({ readers: [failing, failing] });
    expect(
      (await sendVaultOperation(d, { ...base, operation: { kind: 'execute', item } })).kind,
    ).toBe('would-fail');
    expect(d.requests).toEqual([]);
  });
});

describe('reads before the sheet', () => {
  const refusedOnce = <T>(answer: T) => {
    let asked = 0;
    return () => {
      asked += 1;
      return asked === 1 ? Promise.reject(new Error('Too Many Requests')) : Promise.resolve(answer);
    };
  };
  const queue = { ...base, operation: { kind: 'queue', item } } as const;

  // A public node can refuse bursts for longer than one request waits for it.
  it.each([
    ['nonce', () => reader({ transactionCount: refusedOnce(4) })],
    ['gas estimate', () => reader({ estimateGas: refusedOnce(100_000n) })],
    ['balance', () => reader({ balance: refusedOnce(10n ** 17n) })],
  ])('looks again when the %s is turned away once, and signs once', async (_read, busy) => {
    const d = deps({ readers: [busy(), reader()] });
    expect((await sendVaultOperation(d, queue)).kind).toBe('sent');
    expect(d.requests).toHaveLength(1);
  });

  it('stays unreachable, with nothing signed, when one source never answers', async () => {
    const dead = reader({ transactionCount: () => Promise.reject(new Error('down')) });
    const d = deps({ readers: [dead, reader()] });
    expect(await sendVaultOperation(d, queue)).toEqual({ kind: 'unreachable' });
    expect(d.requests).toEqual([]);
  });
});

describe('sendTopUp', () => {
  it('sends the amount to the guardian as a plain transfer', async () => {
    const d = deps({});
    const result = await sendTopUp(d, {
      chain,
      from: owner,
      walletId: base.walletId,
      guardian,
      amount: 7n,
    });
    expect(result.kind).toBe('sent');
    expect(d.requests).toHaveLength(1);
  });
});

describe('sendGuardianCancel', () => {
  it('signs the core-built call from the guardian account and broadcasts it', async () => {
    const d = deps({});
    const canceller = config.canceller;
    const result = await sendGuardianCancel(d, {
      chain,
      from: guardian,
      walletId: base.walletId,
      call: { to: canceller, data: '0xc0de', value: 0n },
    });
    expect(result.kind).toBe('sent');
    expect(d.requests).toHaveLength(1);
  });

  it('hands the simulation verdict to the sheet, so a verified stop needs only a tap', async () => {
    const d = deps({});
    const queries: string[] = [];
    d.verdict = (query) => {
      queries.push(query.from);
      return Promise.resolve({
        ok: true,
        verdict: { envelope: 'AA==', requestHash: '00', minBlock: '100' },
        implementations: [],
      });
    };
    await sendGuardianCancel(d, {
      chain,
      from: guardian,
      walletId: base.walletId,
      call: { to: config.canceller, data: '0xc0de', value: 0n },
    });
    expect(queries).toEqual([guardian]);
    expect(d.requests[0]?.verdicts).toEqual([
      { envelope: 'AA==', requestHash: '00', minBlock: '100' },
    ]);
  });

  it('still asks for the stop when the backend cannot simulate it', async () => {
    const d = deps({});
    d.verdict = () => Promise.reject(new Error('down'));
    const result = await sendGuardianCancel(d, {
      chain,
      from: guardian,
      walletId: base.walletId,
      call: { to: config.canceller, data: '0xc0de', value: 0n },
    });
    expect(result.kind).toBe('sent');
    expect(d.requests[0]?.verdicts).toEqual([]);
  });
});
