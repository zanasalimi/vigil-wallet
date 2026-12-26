import { parseTransaction, serializeTransaction } from 'viem';

import { fakeReader } from '../../test/fakes/reader';
import type { ChainAccess } from '../rpc/access';
import type { ChainReader } from '../rpc/reader';
import type { SentRecord } from '../store/persona';
import { planReplacement } from './replace';

const from = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const to = '0x1111111111111111111111111111111111111111';
const usdc = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';

const original: SentRecord = {
  hash: `0x${'1'.repeat(64)}`,
  chainId: 11155111,
  from,
  to,
  recipientName: null,
  token: null,
  amount: 10n ** 17n,
  symbol: 'ETH',
  decimals: 18,
  nonce: 41,
  rawTransaction: '0x02',
  sentAtMs: 0,
  kind: 'send',
  replaces: null,
  status: 'pending',
  feePaid: null,
  maxFeePerGas: 30n,
  maxPriorityFeePerGas: 2n,
  gasLimit: 21_000n,
  l1FeeBuffer: 0n,
};

const node = (url: string, base = 10n, tip = 2n): ChainReader =>
  fakeReader(url, {
    head: () => Promise.resolve({ number: 5n, timestamp: 1n, baseFeePerGas: base }),
    priorityFee: () => Promise.resolve(tip),
    l1Fee: () => Promise.resolve(100n),
  });

const access = (a: ChainReader, b: ChainReader): ChainAccess => ({
  signingPair: () => [a, b],
  display: () => [a, b],
  ensPair: () => null,
  allDown: () => false,
  setUserUrls: () => undefined,
  probeChainId: () => Promise.resolve({ chainId: 0, block: 0n }),
});

const revokeData =
  '0x095ea7b30000000000000000000000001111111111111111111111111111111111111111' as const;
const revokeRaw = serializeTransaction(
  {
    type: 'eip1559',
    chainId: 11155111,
    nonce: 41,
    to: usdc,
    value: 0n,
    data: revokeData,
    gas: 60_000n,
    maxFeePerGas: 30n,
    maxPriorityFeePerGas: 2n,
  },
  { r: `0x${'1'.repeat(64)}`, s: `0x${'2'.repeat(64)}`, yParity: 0 },
);
const revoked: SentRecord = {
  ...original,
  kind: 'revoke',
  token: usdc,
  amount: 0n,
  gasLimit: 60_000n,
  rawTransaction: revokeRaw,
};

describe('planReplacement', () => {
  it('reads the balance the fee will be paid from', async () => {
    const funded = fakeReader('a', {
      head: () => Promise.resolve({ number: 5n, timestamp: 1n, baseFeePerGas: 10n }),
      priorityFee: () => Promise.resolve(2n),
      balance: () => Promise.resolve(777n),
    });
    const plan = await planReplacement(access(funded, funded), original, 'speed-up');
    expect(plan.ok && plan.balance).toBe(777n);
  });

  it('leaves the balance unknown when neither source answers', async () => {
    const plan = await planReplacement(access(node('a'), node('b')), original, 'speed-up');
    expect(plan.ok && plan.balance).toBeNull();
  });

  it('speeds up a revoke by repeating the signed call at higher fees', async () => {
    const plan = await planReplacement(access(node('a'), node('b')), revoked, 'speed-up');
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(parseTransaction(plan.fast.unsignedTransaction)).toMatchObject({
      nonce: 41,
      to: usdc.toLowerCase(),
      data: revokeData,
      gas: 60_000n,
    });
    expect(plan.fast.maxFeePerGas).toBe(34n);
  });

  it('gives up on a revoke whose signed bytes cannot be read', async () => {
    const plan = await planReplacement(
      access(node('a'), node('b')),
      { ...revoked, rawTransaction: '0x02' },
      'speed-up',
    );
    expect(plan.ok).toBe(false);
  });

  it('rebuilds the same payload at the same nonce with higher fees for speed up', async () => {
    const plan = await planReplacement(access(node('a'), node('b')), original, 'speed-up');
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const fast = parseTransaction(plan.fast.unsignedTransaction);
    expect(fast).toMatchObject({
      nonce: 41,
      value: 10n ** 17n,
      to: to.toLowerCase(),
      gas: 21_000n,
    });
    expect(plan.fast.maxFeePerGas).toBe(34n);
    expect(plan.fastest.maxFeePerGas).toBe(45n);
    expect(plan.slow.maxFeePerGas).toBe(34n);
    expect(plan.slow.nonce).toBe(41);
    expect(plan.fast.cautions).toContain('replaces_pending');
    expect(plan.blocked).toBe(false);
  });

  it('keeps the token transfer data for a token send', async () => {
    const plan = await planReplacement(
      access(node('a'), node('b')),
      { ...original, token: usdc, amount: 5n, to },
      'speed-up',
    );
    expect(plan.ok && parseTransaction(plan.fast.unsignedTransaction)).toMatchObject({
      to: usdc.toLowerCase(),
    });
  });

  it('cancels with zero native value to the sender, 21,000 gas and the Fast fees', async () => {
    const plan = await planReplacement(
      access(node('a'), node('b')),
      { ...original, token: usdc, gasLimit: 90_000n },
      'cancel',
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(parseTransaction(plan.fast.unsignedTransaction)).toMatchObject({
      nonce: 41,
      to: from.toLowerCase(),
      gas: 21_000n,
    });
    expect(plan.fast.gasLimit).toBe(21_000n);
  });

  it('is blocked when the replacement would cost over five times the network suggestion', async () => {
    const plan = await planReplacement(
      access(node('a'), node('b')),
      { ...original, maxFeePerGas: 1_000n, maxPriorityFeePerGas: 400n },
      'speed-up',
    );
    expect(plan.ok && plan.blocked).toBe(true);
  });

  it('is unreachable without two sources', async () => {
    const none: ChainAccess = { ...access(node('a'), node('b')), signingPair: () => null };
    expect(await planReplacement(none, original, 'speed-up')).toEqual({ ok: false });
  });
});
