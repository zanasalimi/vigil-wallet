import { BaseError, encodeAbiParameters, parseTransaction } from 'viem';

import { fakeReader } from '../../test/fakes/reader';
import { chainById } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import type { ChainReader } from '../rpc/reader';
import { prepareCall, prepareSend, type SendDraft } from './prepare';

const from = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const to = '0x1111111111111111111111111111111111111111';
const usdc = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';

function accessOf(first: ChainReader, second: ChainReader): ChainAccess {
  return {
    signingPair: () => [first, second],
    display: () => [first, second],
    ensPair: () => null,
    allDown: () => false,
    setUserUrls: () => undefined,
    probeChainId: () => Promise.resolve({ chainId: 0, block: 0n }),
  };
}

const head = (number: bigint, base = 10n) => ({ number, timestamp: 1000n, baseFeePerGas: base });

function node(url: string, overrides: Partial<ChainReader> = {}) {
  return fakeReader(url, {
    head: () => Promise.resolve(head(100n)),
    transactionCount: () => Promise.resolve(41),
    priorityFee: () => Promise.resolve(2n),
    estimateGas: () => Promise.resolve(50_000n),
    l1Fee: () => Promise.resolve(100n),
    ...overrides,
  });
}

function draft(overrides: Partial<SendDraft> = {}): SendDraft {
  return {
    chain: chainById(11155111),
    from,
    recipient: to,
    asset: { kind: 'native' },
    amount: 10n ** 17n,
    recipientIsPlainAddress: true,
    cautions: [],
    ...overrides,
  };
}

const noSleep = () => Promise.resolve();

const plain = () => node('a', { estimateGas: () => Promise.resolve(21_000n) });

describe('prepareSend', () => {
  it('reads the nonce from the chain and builds an EIP-1559 transaction', async () => {
    const result = await prepareSend(accessOf(plain(), node('b')), draft());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.prepared).toMatchObject({
      nonce: 41,
      headBlock: 100n,
      gasLimit: 21_000n,
      maxFeePerGas: 22n,
      maxPriorityFeePerGas: 2n,
      l1FeeBuffer: 0n,
      maxTotalFee: 21_000n * 22n,
      cautions: [],
    });
    expect(parseTransaction(result.prepared.unsignedTransaction)).toMatchObject({
      nonce: 41,
      chainId: 11155111,
    });
  });

  it('asks the node for the gas of a native send, which is more when it creates an account', async () => {
    const result = await prepareSend(
      accessOf(node('a', { estimateGas: () => Promise.resolve(207_391n) }), node('b')),
      draft(),
    );
    expect(result.ok && result.prepared.gasLimit).toBe(207_391n);
  });

  it('estimates gas with a 20 percent margin for a token transfer', async () => {
    const result = await prepareSend(
      accessOf(node('a'), node('b')),
      draft({
        asset: { kind: 'token', address: usdc, symbol: 'USDC', decimals: 6, listed: true },
        amount: 1_000_000n,
      }),
    );
    expect(result.ok && result.prepared.gasLimit).toBe(60_000n);
  });

  it('hands the core the time of the newest block it read', async () => {
    const result = await prepareSend(accessOf(node('a'), node('b')), draft());
    expect(result.ok && result.prepared.request.head).toMatchObject({ timestamp: 1000n });
  });

  it('adds the buffered layer-one fee on an OP-stack chain', async () => {
    const result = await prepareSend(
      accessOf(plain(), node('b')),
      draft({ chain: chainById(84532) }),
    );
    expect(result.ok && result.prepared).toMatchObject({
      l1FeeBuffer: 125n,
      maxTotalFee: 21_000n * 22n + 125n,
    });
    expect(result.ok && result.prepared.request.l1FeeEstimate).toBe(100n);
  });

  it('refuses with its own reason while the sources disagree on the nonce', async () => {
    const result = await prepareSend(
      accessOf(node('a', { transactionCount: () => Promise.resolve(40) }), node('b')),
      draft(),
      noSleep,
    );
    expect(result).toEqual({ ok: false, reason: { kind: 'sources-disagree' } });
  });

  it('looks again, so a node that is only behind for a moment does not refuse the send', async () => {
    let asked = 0;
    const behind = node('a', {
      transactionCount: () => Promise.resolve((asked += 1) === 1 ? 40 : 41),
    });
    const result = await prepareSend(accessOf(behind, node('b')), draft(), noSleep);
    expect(result.ok && result.prepared.nonce).toBe(41);
  });

  it('raises the sources caution when the fee readings diverge', async () => {
    const result = await prepareSend(
      accessOf(node('a', { head: () => Promise.resolve(head(100n, 20n)) }), node('b')),
      draft(),
    );
    expect(result.ok && result.prepared.maxFeePerGas).toBe(22n);
    expect(result.ok && result.prepared.cautions).toEqual(['sources_disagree']);
  });

  it('keeps the recipient cautions', async () => {
    const result = await prepareSend(
      accessOf(node('a'), node('b')),
      draft({ cautions: ['address_lookalike'] }),
    );
    expect(result.ok && result.prepared.cautions).toEqual(['address_lookalike']);
  });

  // A 7702 delegate can be a sweeper that forwards whatever arrives, so the review must say so.
  it('keeps the caution for a recipient that delegates its code', async () => {
    const result = await prepareSend(
      accessOf(node('a'), node('b')),
      draft({ cautions: ['recipient_delegated'] }),
    );
    expect(result.ok && result.prepared.cautions).toEqual(['recipient_delegated']);
  });

  it('is unreachable without two live sources or when a nonce read fails', async () => {
    const none: ChainAccess = { ...accessOf(node('a'), node('b')), signingPair: () => null };
    expect(await prepareSend(none, draft(), noSleep)).toEqual({
      ok: false,
      reason: { kind: 'unreachable' },
    });
    const failing = node('b', { transactionCount: () => Promise.reject(new Error('down')) });
    expect(await prepareSend(accessOf(node('a'), failing), draft(), noSleep)).toEqual({
      ok: false,
      reason: { kind: 'unreachable' },
    });
  });

  it('says the transfer would fail, with the decoded reason when there is one', async () => {
    const data =
      `0x08c379a0${encodeAbiParameters([{ type: 'string' }], ['ERC20: transfer amount exceeds balance']).slice(2)}` as const;
    const revert = new BaseError('execution reverted', {
      cause: Object.assign(new Error('x'), { data }),
    });
    const result = await prepareSend(
      accessOf(node('a', { estimateGas: () => Promise.reject(revert) }), node('b')),
      draft({ asset: { kind: 'token', address: usdc, symbol: 'USDC', decimals: 6, listed: true } }),
    );
    expect(result).toEqual({
      ok: false,
      reason: { kind: 'would-fail', reason: 'ERC20: transfer amount exceeds balance' },
    });
  });
});

describe('a gas estimate that fails', () => {
  const failingWith = (error: Error) =>
    prepareSend(
      accessOf(node('a', { estimateGas: () => Promise.reject(error) }), node('b')),
      draft({ asset: { kind: 'token', address: usdc, symbol: 'USDC', decimals: 6, listed: true } }),
      noSleep,
    );

  it('is a network problem, not a refusal, when the node timed out or turned the request away', async () => {
    for (const error of [
      new Error('request timed out'),
      new BaseError('HTTP request failed', { details: 'Status: 429' }),
      Object.assign(new Error('rate limit exceeded'), { code: -32005 }),
    ]) {
      expect(await failingWith(error)).toEqual({ ok: false, reason: { kind: 'unreachable' } });
    }
  });

  it('is a refusal when the node says the call reverts, even without a reason', async () => {
    for (const error of [
      new BaseError('Execution reverted for an unknown reason.'),
      Object.assign(new Error('execution reverted'), { code: 3 }),
      new BaseError('insufficient funds for gas * price + value'),
      // How a revm-based node words the same shortfall.
      new BaseError('EVM error: OutOfFunds'),
    ]) {
      expect(await failingWith(error)).toEqual({
        ok: false,
        reason: { kind: 'would-fail', reason: null },
      });
    }
  });
});

describe('prepareCall with high priority', () => {
  const call = { to, value: 0n, data: '0x095ea7b3' } as const;
  const history = { nextBaseFee: 10n * 10n ** 9n, tips: [3n * 10n ** 9n] };

  it('takes the tip from recent blocks instead of the node suggestion', async () => {
    const reader = (url: string) => node(url, { feeHistory: () => Promise.resolve(history) });
    const result = await prepareCall(accessOf(reader('a'), reader('b')), {
      chain: chainById(11155111),
      from,
      call,
      nativeToPlainAddress: false,
      assets: [],
      cautions: [],
      priority: 'high',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.prepared.maxPriorityFeePerGas).toBe(3n * 10n ** 9n);
    expect(result.prepared.maxFeePerGas).toBe(23n * 10n ** 9n);
    expect(result.prepared.nonce).toBe(41);
  });

  it('is unreachable when the fee history is not available', async () => {
    const result = await prepareCall(accessOf(node('a'), node('b')), {
      chain: chainById(11155111),
      from,
      call,
      nativeToPlainAddress: false,
      assets: [],
      cautions: [],
      priority: 'high',
    });
    expect(result).toEqual({ ok: false, reason: { kind: 'unreachable' } });
  });
});

describe('looking again before the review', () => {
  /** Turns one read away, as a public node does with a burst, and answers the next. */
  function refusedOnce<T>(answer: T) {
    let asked = 0;
    return () => {
      asked += 1;
      return asked === 1 ? Promise.reject(new Error('Too Many Requests')) : Promise.resolve(answer);
    };
  }

  it.each([
    ['nonce', () => node('b', { transactionCount: refusedOnce(41) })],
    ['fee', () => node('b', { priorityFee: refusedOnce(2n) })],
  ])('reads again when the %s is turned away once', async (_read, busy) => {
    const result = await prepareSend(accessOf(plain(), busy()), draft(), noSleep);
    expect(result.ok).toBe(true);
  });

  it('takes a refusal by the chain as the answer and does not ask again', async () => {
    const estimate = jest.fn(() => Promise.reject(new Error('execution reverted')));
    const result = await prepareSend(
      accessOf(node('a', { estimateGas: estimate }), node('b')),
      draft(),
      noSleep,
    );
    expect(result).toEqual({ ok: false, reason: { kind: 'would-fail', reason: null } });
    expect(estimate).toHaveBeenCalledTimes(1);
  });
});
