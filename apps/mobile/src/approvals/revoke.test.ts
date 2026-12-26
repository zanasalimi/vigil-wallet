import { encodeAbiParameters, keccak256, type Hex } from 'viem';

import { fakeReader } from '../../test/fakes/reader';
import { fakeSigner } from '../../test/fakes/signer';
import { accessWith, testAccount } from '../../test/fakes/services';
import { chainById } from '../chains/chains';
import type { ChainReader } from '../rpc/reader';
import type { SigningOutcome } from '../signing/signer';
import { emptyPersona } from '../store/persona';
import { createStore } from '../store/store';
import { executeRevoke, type RevokeDeps } from './revoke';
import { permit2 } from './confirm';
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
    builder: options.builder ?? {
      build: () => ({ to: token, data: '0x095ea7b3' }),
      invalidatePermits: () => null,
    },
    persona,
    nowMs: () => 7000,
    sleep: () => Promise.resolve(),
  };
  return { deps, signer, persona };
}

/** Turns one read away, as a public node does with a burst, and answers the next. */
function refusedOnce<T>(answer: T) {
  let asked = 0;
  return () => {
    asked += 1;
    return asked === 1 ? Promise.reject(new Error('Too Many Requests')) : Promise.resolve(answer);
  };
}

const request = {
  chain,
  from: testAccount.address,
  walletId: testAccount.walletId,
  record,
  symbol: 'TKN',
};

describe('a read turned away before the sheet', () => {
  it.each([
    ['nonce', () => node('a', { transactionCount: refusedOnce(8) })],
    ['gas estimate', () => node('a', { estimateGas: refusedOnce(40_000n) })],
    ['balance', () => node('a', { balance: refusedOnce(10n ** 18n) })],
  ])('reads the %s again and opens the sheet once', async (_read, busy) => {
    const { deps, signer } = build(
      { kind: 'signed', rawTransaction: '0x02' },
      { readers: [busy(), node('b')] },
    );
    expect((await executeRevoke(deps, request)).kind).toBe('sent');
    expect(signer.requests).toHaveLength(1);
  });
});

describe('executeRevoke', () => {
  it('says the sources disagree rather than that the network is unreachable', async () => {
    const { deps, signer } = build(
      { kind: 'signed', rawTransaction: '0x02' },
      { readers: [node('a', { transactionCount: () => Promise.resolve(9) }), node('b')] },
    );
    expect(await executeRevoke(deps, request)).toEqual({ kind: 'sources-disagree' });
    expect(signer.requests).toHaveLength(0);
  });

  it('records a sent revoke so it shows in history and can be sped up', async () => {
    const { deps, persona } = build({ kind: 'signed', rawTransaction: '0x02' });
    const result = await executeRevoke(deps, {
      chain,
      from: testAccount.address,
      walletId: testAccount.walletId,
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
      walletId: testAccount.walletId,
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
          invalidatePermits: () => null,
        },
      },
    );
    await executeRevoke(deps, {
      chain,
      from: testAccount.address,
      walletId: testAccount.walletId,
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
      walletId: testAccount.walletId,
      record,
      symbol: 'TKN',
    });
    expect(result).toEqual({ kind: 'sent', hash: keccak256('0x02') });
    expect(result).not.toHaveProperty('permits');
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
      walletId: testAccount.walletId,
      record,
      symbol: 'TKN',
    });
    expect(signer.requests[0]?.verdicts).toEqual([
      { envelope: 'AA==', requestHash: '00', minBlock: '36' },
    ]);
  });

  it('adds a risk answer for each address the core names', async () => {
    const { deps, signer } = build({ kind: 'cancelled' });
    const roles: string[] = [];
    deps.riskSubjects = () => [{ address: record.token, role: 'target' }];
    deps.risk = (query) => {
      roles.push(query.role);
      return Promise.resolve({
        ok: true,
        verdict: { envelope: 'AQ==', requestHash: '01', minBlock: '36' },
      });
    };
    await executeRevoke(deps, {
      chain,
      from: testAccount.address,
      walletId: testAccount.walletId,
      record,
      symbol: 'TKN',
    });
    expect(roles).toEqual(['target']);
    expect(signer.requests[0]?.verdicts).toEqual([
      { envelope: 'AQ==', requestHash: '01', minBlock: '36' },
    ]);
  });

  it('still revokes when the backend is down, with no verdict', async () => {
    const { deps, signer } = build({ kind: 'cancelled' });
    deps.verdict = () => Promise.resolve({ ok: false, reason: 'unavailable' });
    await executeRevoke(deps, {
      chain,
      from: testAccount.address,
      walletId: testAccount.walletId,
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
      walletId: testAccount.walletId,
      record,
      symbol: 'TKN',
    });
    expect(result.kind).toBe('short-of-fee');
    if (result.kind === 'short-of-fee') expect(result.shortfall).toBeGreaterThan(0n);
    expect(signer.requests).toEqual([]);
  });

  it('is unavailable when the core cannot build the call', async () => {
    const { deps, signer } = build(
      { kind: 'cancelled' },
      { builder: { build: () => null, invalidatePermits: () => null } },
    );
    expect(
      await executeRevoke(deps, {
        chain,
        from: testAccount.address,
        walletId: testAccount.walletId,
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
        walletId: testAccount.walletId,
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
      walletId: testAccount.walletId,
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
      walletId: testAccount.walletId,
      record,
      symbol: 'TKN',
    });
    expect(result.kind).toBe('broadcast-failed');
  });
});

describe('revoking a Permit2 grant', () => {
  const permitRecord: ApprovalRecord = { ...record, standard: 'permit2' };
  const allowance = (nonce: bigint): Hex =>
    encodeAbiParameters(
      [{ type: 'uint160' }, { type: 'uint48' }, { type: 'uint48' }],
      [5n, 9_999, Number(nonce)],
    );
  const invalidation = { to: permit2, data: '0x65d9723c' } as const;
  const input = {
    chain,
    from: testAccount.address,
    walletId: testAccount.walletId,
    record: permitRecord,
    symbol: 'TKN',
  };

  function permitWorld(options: { nonces?: [bigint, bigint]; outcomes?: SigningOutcome[] } = {}) {
    const [first, second] = options.nonces ?? [41n, 41n];
    // The chain counts pending transactions, so the second call gets the next nonce.
    let sentSoFar = () => 0;
    const readers = [first, second].map((nonce, at) =>
      node(String(at), {
        call: () => Promise.resolve(allowance(nonce)),
        transactionCount: () => Promise.resolve(8 + sentSoFar()),
      }),
    );
    const asked: bigint[] = [];
    const base = build(
      { kind: 'signed', rawTransaction: '0x02' },
      {
        readers,
        builder: {
          build: () => ({ to: permit2, data: '0x87517c45' }),
          invalidatePermits: (_record, nonce) => {
            asked.push(nonce);
            return invalidation;
          },
        },
      },
    );
    const outcomes = [...(options.outcomes ?? [])];
    const requests = base.signer.requests;
    base.deps.signer = {
      ...base.signer,
      requestSignature: (request) => {
        requests.push(request);
        return Promise.resolve(outcomes.shift() ?? { kind: 'signed', rawTransaction: '0x02' });
      },
    };
    sentSoFar = () => base.persona.get().sent.length;
    return { ...base, asked, requests };
  }

  it('also sends the call that ends the permits already signed, from the nonce on the chain', async () => {
    const { deps, asked, requests, persona } = permitWorld();
    const result = await executeRevoke(deps, input);
    expect(result).toMatchObject({ kind: 'sent', permits: 'cancelled' });
    expect(asked).toEqual([41n]);
    expect(requests).toHaveLength(2);
    expect(persona.get().sent.map((entry) => entry.kind)).toEqual(['revoke', 'revoke']);
    // Two transactions, so two nonces.
    expect(
      persona
        .get()
        .sent.map((entry) => entry.nonce)
        .sort(),
    ).toEqual([8, 9]);
  });

  it('still reports the revoke when the owner declines the second signature', async () => {
    const { deps, persona } = permitWorld({
      outcomes: [{ kind: 'signed', rawTransaction: '0x02' }, { kind: 'cancelled' }],
    });
    const result = await executeRevoke(deps, input);
    expect(result).toMatchObject({ kind: 'sent', permits: 'not-cancelled' });
    expect(persona.get().sent).toHaveLength(1);
  });

  it('does not ask for the second signature when the nonce cannot be read reliably', async () => {
    const { deps, requests } = permitWorld({ nonces: [41n, 40n] });
    const result = await executeRevoke(deps, input);
    expect(result).toMatchObject({ kind: 'sent', permits: 'not-cancelled' });
    expect(requests).toHaveLength(1);
  });

  it('reads the permit nonce again when it is turned away once', async () => {
    const world = permitWorld();
    const pair = world.deps.access.signingPair(chain);
    if (pair === null) throw new Error('no pair');
    jest.spyOn(pair[0], 'call').mockRejectedValueOnce(new Error('Too Many Requests'));
    const result = await executeRevoke(world.deps, input);
    expect(result).toMatchObject({ kind: 'sent', permits: 'cancelled' });
    expect(world.requests).toHaveLength(2);
  });

  it('never goes on to the second call when the revoke itself was not sent', async () => {
    const { deps, requests } = permitWorld({ outcomes: [{ kind: 'cancelled' }] });
    expect(await executeRevoke(deps, input)).toEqual({ kind: 'cancelled' });
    expect(requests).toHaveLength(1);
  });
});
