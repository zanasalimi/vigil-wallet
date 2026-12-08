import { keccak256 } from 'viem';

import { fakeReader } from '../../test/fakes/reader';
import { fakeSigner } from '../../test/fakes/signer';
import { accessWith, testAccount } from '../../test/fakes/services';
import { chainById } from '../chains/chains';
import type { ChainReader } from '../rpc/reader';
import type { SigningOutcome } from '../signing/signer';
import { emptyPersona } from '../store/persona';
import { createStore } from '../store/store';
import { executeRevoke, type RevokeDeps } from './revoke';
import type { ApprovalRecord } from './types';

const token = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const spender = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const chain = chainById(11155111);
const gwei = 10n ** 9n;
const record: ApprovalRecord = {
  token,
  spender,
  standard: 'erc20',
  amount: 1n,
  tokenId: null,
  blockNumber: 1n,
  approvedAtMs: null,
};

function node(url: string, overrides: Partial<ChainReader> = {}) {
  return fakeReader(url, {
    head: () => Promise.resolve({ number: 100n, timestamp: 1000n, baseFeePerGas: gwei }),
    balance: () => Promise.resolve(10n ** 18n),
    transactionCount: () => Promise.resolve(8),
    priorityFee: () => Promise.resolve(gwei),
    estimateGas: () => Promise.resolve(40_000n),
    feeHistory: () => Promise.resolve({ nextBaseFee: gwei, tips: [2n * gwei] }),
    broadcast: (raw) => Promise.resolve(keccak256(raw)),
    ...overrides,
  });
}

function build(
  outcome: SigningOutcome,
  options: { readers?: ChainReader[]; builder?: RevokeDeps['builder'] } = {},
) {
  const signer = fakeSigner(outcome, [testAccount]);
  const persona = createStore(emptyPersona);
  const deps: RevokeDeps = {
    access: accessWith(options.readers ?? [node('a'), node('b')]),
    signer,
    builder: options.builder ?? { build: () => ({ to: token, data: '0x095ea7b3' }) },
    persona,
    nowMs: () => 7000,
  };
  return { deps, signer, persona };
}

describe('executeRevoke', () => {
  it('records a sent revoke so it shows in history and can be sped up', async () => {
    const { deps, persona } = build({ kind: 'signed', rawTransaction: '0x02' });
    const result = await executeRevoke(deps, {
      chain,
      from: testAccount.address,
      signer: testAccount.signer,
      record,
      symbol: 'TKN',
    });
    expect(result.kind).toBe('sent');
    expect(persona.get().sent[0]).toMatchObject({
      kind: 'revoke',
      from: testAccount.address,
      to: spender,
      token,
      amount: 0n,
      symbol: 'TKN',
      nonce: 8,
      rawTransaction: '0x02',
      status: 'pending',
      sentAtMs: 7000,
      replaces: null,
    });
  });

  it('records nothing when nothing was sent', async () => {
    const { deps, persona } = build({ kind: 'cancelled' });
    await executeRevoke(deps, {
      chain,
      from: testAccount.address,
      signer: testAccount.signer,
      record,
      symbol: 'TKN',
    });
    expect(persona.get().sent).toHaveLength(0);
  });

  it('has the core build the call, prices a high priority fee and reads the nonce from the chain', async () => {
    const built: ApprovalRecord[] = [];
    const { deps, signer } = build(
      { kind: 'signed', rawTransaction: '0x02' },
      {
        builder: {
          build: (entry) => {
            built.push(entry);
            return { to: token, data: '0x095ea7b3' };
          },
        },
      },
    );
    await executeRevoke(deps, {
      chain,
      from: testAccount.address,
      signer: testAccount.signer,
      record,
      symbol: 'TKN',
    });
    expect(built).toEqual([record]);
    const [request] = signer.requests;
    expect(request?.chainId).toBe(11155111);
    expect(request?.requester).toBeUndefined();
    expect(request?.unsignedTransaction.startsWith('0x02')).toBe(true);
    expect(request?.cautions).toEqual([]);
  });

  it('broadcasts what the signer returned and reports the hash', async () => {
    const { deps } = build({ kind: 'signed', rawTransaction: '0x02' });
    const result = await executeRevoke(deps, {
      chain,
      from: testAccount.address,
      signer: testAccount.signer,
      record,
      symbol: 'TKN',
    });
    expect(result).toEqual({ kind: 'sent', hash: keccak256('0x02') });
  });

  it('passes the simulation verdict to the signer when the backend gives one', async () => {
    const { deps, signer } = build({ kind: 'cancelled' });
    deps.verdict = () =>
      Promise.resolve({
        ok: true,
        verdict: { envelope: 'AA==', requestHash: '00', minBlock: '36' },
        implementations: [],
      });
    await executeRevoke(deps, {
      chain,
      from: testAccount.address,
      signer: testAccount.signer,
      record,
      symbol: 'TKN',
    });
    expect(signer.requests[0]?.verdicts).toEqual([
      { envelope: 'AA==', requestHash: '00', minBlock: '36' },
    ]);
  });

  it('still revokes when the backend is down, with no verdict', async () => {
    const { deps, signer } = build({ kind: 'cancelled' });
    deps.verdict = () => Promise.resolve({ ok: false, reason: 'unavailable' });
    await executeRevoke(deps, {
      chain,
      from: testAccount.address,
      signer: testAccount.signer,
      record,
      symbol: 'TKN',
    });
    expect(signer.requests[0]?.verdicts).toEqual([]);
  });

  it('stops before the sheet and names the shortfall when the balance cannot pay the fee', async () => {
    const poor = (url: string) => node(url, { balance: () => Promise.resolve(1000n) });
    const { deps, signer } = build({ kind: 'cancelled' }, { readers: [poor('a'), poor('b')] });
    const result = await executeRevoke(deps, {
      chain,
      from: testAccount.address,
      signer: testAccount.signer,
      record,
      symbol: 'TKN',
    });
    expect(result.kind).toBe('short-of-fee');
    if (result.kind === 'short-of-fee') expect(result.shortfall).toBeGreaterThan(0n);
    expect(signer.requests).toEqual([]);
  });

  it('is unavailable when the core cannot build the call', async () => {
    const { deps, signer } = build({ kind: 'cancelled' }, { builder: { build: () => null } });
    expect(
      await executeRevoke(deps, {
        chain,
        from: testAccount.address,
        signer: testAccount.signer,
        record,
        symbol: 'TKN',
      }),
    ).toEqual({ kind: 'unavailable' });
    expect(signer.requests).toEqual([]);
  });

  it('reports unreachable chains without opening the sheet', async () => {
    const down = (url: string) =>
      node(url, { transactionCount: () => Promise.reject(new Error('x')) });
    const { deps, signer } = build({ kind: 'cancelled' }, { readers: [down('a'), down('b')] });
    expect(
      await executeRevoke(deps, {
        chain,
        from: testAccount.address,
        signer: testAccount.signer,
        record,
        symbol: 'TKN',
      }),
    ).toEqual({ kind: 'unreachable' });
    expect(signer.requests).toEqual([]);
  });

  it.each([
    [{ kind: 'cancelled' }, 'cancelled'],
    [{ kind: 'locked' }, 'locked'],
    [{ kind: 'unavailable' }, 'unavailable'],
    [{ kind: 'blocked', reasons: ['x'] }, 'blocked'],
  ] as const)('passes %j through without broadcasting', async (outcome, kind) => {
    const { deps } = build(outcome);
    const result = await executeRevoke(deps, {
      chain,
      from: testAccount.address,
      signer: testAccount.signer,
      record,
      symbol: 'TKN',
    });
    expect(result.kind).toBe(kind);
  });

  it('reports a failed broadcast', async () => {
    const failing = (url: string) =>
      node(url, { broadcast: () => Promise.reject(new Error('nope')) });
    const { deps } = build(
      { kind: 'signed', rawTransaction: '0x02' },
      { readers: [failing('a'), failing('b')] },
    );
    const result = await executeRevoke(deps, {
      chain,
      from: testAccount.address,
      signer: testAccount.signer,
      record,
      symbol: 'TKN',
    });
    expect(result.kind).toBe('broadcast-failed');
  });
});
