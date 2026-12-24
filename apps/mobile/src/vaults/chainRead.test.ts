import { encodeAbiParameters, encodeFunctionData, toHex, type Hex } from 'viem';

import { answerBatches, fakeReader } from '../../test/fakes/reader';
import type { ReaderPair } from '../rpc/access';
import type { ChainReader } from '../rpc/reader';
import type { ReadCall, VaultCore } from './core';
import {
  awaitReceipt,
  lookReceipt,
  readDelayState,
  readItemMeta,
  readSafeNonce,
  verifyVault,
} from './chainRead';
import { delayAbi } from './delayAbi';
import { safeAbi } from './safeAbi';
import type { VaultConfig } from './types';

const owner = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const guardian = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const safe = '0x1111111111111111111111111111111111111111';
const delay = '0x2222222222222222222222222222222222222222';
const canceller = '0x3333333333333333333333333333333333333333';
const config: VaultConfig = {
  chainId: 84532,
  safe,
  delay,
  canceller,
  owner,
  guardian,
  cooldownSecs: 172_800,
  expirationSecs: 604_800,
};
const word = (value: bigint): Hex => encodeAbiParameters([{ type: 'uint256' }], [value]);

function delayReader(values: Record<string, bigint>, head = 1_200_000n): ChainReader {
  return fakeReader('https://a.example', {
    call: answerBatches(
      (to, data) => {
        expect(to).toBe(delay);
        for (const name of ['txNonce', 'queueNonce', 'txCooldown', 'txExpiration'] as const) {
          if (data === encodeFunctionData({ abi: delayAbi, functionName: name })) {
            return Promise.resolve(word(values[name] ?? 0n));
          }
        }
        return Promise.reject(new Error(`unexpected call ${data}`));
      },
      () => head,
    ),
  });
}
const values = { txNonce: 5n, queueNonce: 8n, txCooldown: 172_800n, txExpiration: 604_800n };
const pairOf = (a: ChainReader, b: ChainReader = a): ReaderPair => [a, b];

describe('readDelayState', () => {
  it('asks each source once, for the counters and the clock together', async () => {
    const requests: string[] = [];
    const counted = (url: string): ChainReader => {
      const inner = delayReader(values);
      return {
        ...inner,
        url,
        call: (to, data) => {
          requests.push(`${url} call`);
          return inner.call(to, data);
        },
        head: () => {
          requests.push(`${url} head`);
          return inner.head();
        },
      };
    };
    await readDelayState(pairOf(counted('a'), counted('b')), delay);
    expect(requests.sort()).toEqual(['a call', 'b call']);
  });

  it('reads both nonces, the cooldown, the expiry and the chain clock', async () => {
    expect(await readDelayState(pairOf(delayReader(values)), delay)).toEqual({
      txNonce: 5n,
      queueNonce: 8n,
      cooldown: 172_800n,
      expiration: 604_800n,
      headTimestamp: 1_200_000n,
    });
  });

  it('agrees across sources a block apart and keeps the earlier clock', async () => {
    const ahead = delayReader(values, 1_200_002n);
    expect(await readDelayState(pairOf(ahead, delayReader(values)), delay)).toMatchObject({
      txNonce: 5n,
      headTimestamp: 1_200_000n,
    });
    expect(await readDelayState(pairOf(delayReader(values), ahead), delay)).toMatchObject({
      headTimestamp: 1_200_000n,
    });
  });

  it('is unavailable when the two sources keep disagreeing', async () => {
    const other = delayReader({ ...values, queueNonce: 9n });
    const waits: number[] = [];
    const wait = (ms: number) => {
      waits.push(ms);
      return Promise.resolve();
    };
    expect(await readDelayState(pairOf(delayReader(values), other), delay, wait)).toBeNull();
    expect(waits.length).toBeGreaterThan(0);
  });

  it('reads again when one source has not seen the newest block yet', async () => {
    let reads = 0;
    const behind = delayReader(values);
    const catchingUp: ChainReader = {
      ...behind,
      call: (to, data) => {
        reads += 1;
        return reads === 1
          ? delayReader({ ...values, txNonce: 4n }).call(to, data)
          : behind.call(to, data);
      },
    };
    const state = await readDelayState(pairOf(delayReader(values), catchingUp), delay, () =>
      Promise.resolve(),
    );
    expect(state).toMatchObject({ txNonce: 5n });
  });

  it('is unavailable when a source keeps failing', async () => {
    const broken = fakeReader('https://b.example');
    expect(
      await readDelayState(pairOf(delayReader(values), broken), delay, () => Promise.resolve()),
    ).toBeNull();
  });

  it('reads again when a source turns one request away', async () => {
    let calls = 0;
    const good = delayReader(values);
    const limited: ChainReader = {
      ...good,
      call: (to, data) => {
        calls += 1;
        return calls === 1 ? Promise.reject(new Error('rate limit exceeded')) : good.call(to, data);
      },
    };
    const state = await readDelayState(pairOf(good, limited), delay, () => Promise.resolve());
    expect(state).toMatchObject({ txNonce: 5n });
  });

  it('is unavailable when the queue is behind the executed count', async () => {
    const odd = delayReader({ ...values, queueNonce: 4n });
    expect(await readDelayState(pairOf(odd), delay)).toBeNull();
  });
});

describe('readItemMeta', () => {
  const noWait = (): Promise<void> => Promise.resolve();
  const hash: Hex = `0x${'ab'.repeat(32)}`;
  let requests = 0;
  const reader = fakeReader('https://a.example', {
    call: answerBatches((_to, data) =>
      Promise.resolve(
        data === encodeFunctionData({ abi: delayAbi, functionName: 'txHash', args: [6n] })
          ? hash
          : word(1_000_000n),
      ),
    ),
  });
  const counting: ChainReader = {
    ...reader,
    call: (to, data) => {
      requests += 1;
      return reader.call(to, data);
    },
  };

  it('asks each source once for the hash and the time together', async () => {
    requests = 0;
    await readItemMeta(pairOf(counting), delay, 6n);
    expect(requests).toBe(2);
  });

  it('reads the stored hash and the time an item was queued', async () => {
    expect(await readItemMeta(pairOf(reader), delay, 6n)).toEqual({
      txHash: hash,
      queuedAt: 1_000_000n,
    });
  });

  it('is null when a source keeps disagreeing', async () => {
    const other = fakeReader('https://b.example', {
      call: answerBatches(() => Promise.resolve(word(1n))),
    });
    expect(await readItemMeta(pairOf(reader, other), delay, 6n, noWait)).toBeNull();
  });

  it('asks again when a source turns a read away once', async () => {
    let refused = false;
    const flaky: ChainReader = {
      ...reader,
      call: (to, data) => {
        if (!refused) {
          refused = true;
          return Promise.reject(new Error('429'));
        }
        return reader.call(to, data);
      },
    };
    expect(await readItemMeta(pairOf(flaky, reader), delay, 6n, noWait)).toEqual({
      txHash: hash,
      queuedAt: 1_000_000n,
    });
  });
});

describe('verifyVault', () => {
  const calls: ReadCall[] = [
    { to: safe, data: null },
    { to: safe, data: '0x0102' },
  ];
  const core = (
    check: ReturnType<VaultCore['verify']>,
  ): Pick<VaultCore, 'readCalls' | 'verify'> => ({
    readCalls: () => calls,
    verify: jest.fn(() => check),
  });
  const reads = (code: Hex, answer: Hex) =>
    fakeReader('https://a.example', {
      code: (address) => {
        expect(address).toBe(safe);
        return Promise.resolve(code);
      },
      call: (_to, data) => {
        expect(data).toBe('0x0102');
        return Promise.resolve(answer);
      },
    });

  const noWait = () => Promise.resolve();

  it('hands the core what both sources returned, in order, and says protected only on a pass', async () => {
    const pass = core({ kind: 'protected' });
    const result = await verifyVault(pairOf(reads('0x6080', '0x01')), pass, config);
    expect(result).toEqual({ kind: 'protected', evidence: ['0x6080', '0x01'] });
    expect(pass.verify).toHaveBeenCalledWith(config, [
      new Uint8Array([0x60, 0x80]),
      new Uint8Array([0x01]),
    ]);
  });

  it('reports the first mismatch the core names', async () => {
    const result = await verifyVault(
      pairOf(reads('0x6080', '0x01')),
      core({ kind: 'mismatch', field: 'guard' }),
      config,
    );
    expect(result).toEqual({ kind: 'mismatch', field: 'guard' });
  });

  it('never says protected when the two sources returned different state', async () => {
    const pass = core({ kind: 'protected' });
    const result = await verifyVault(
      pairOf(reads('0x6080', '0x01'), reads('0x6080', '0x02')),
      pass,
      config,
      noWait,
    );
    expect(result).toEqual({ kind: 'unavailable' });
    expect(pass.verify).not.toHaveBeenCalled();
  });

  it('is unavailable when a read fails, and when the core itself errors', async () => {
    const failing = fakeReader('https://b.example');
    expect(await verifyVault(pairOf(failing), core({ kind: 'protected' }), config, noWait)).toEqual(
      { kind: 'unavailable' },
    );
    expect(
      await verifyVault(pairOf(reads('0x6080', '0x01')), core({ kind: 'error' }), config, noWait),
    ).toEqual({ kind: 'unavailable' });
  });

  it('reads again when a public node turns a burst away, and still passes only on agreement', async () => {
    let refused = 0;
    const good = reads('0x6080', '0x01');
    const flaky: ChainReader = {
      ...good,
      call: (to, data) => {
        if (refused < 1) {
          refused += 1;
          return Promise.reject(new Error('429'));
        }
        return good.call(to, data);
      },
    };
    const waits: number[] = [];
    const wait = (ms: number) => {
      waits.push(ms);
      return Promise.resolve();
    };
    const pass = core({ kind: 'protected' });
    const result = await verifyVault(pairOf(flaky, good), pass, config, wait);
    expect(result).toEqual({ kind: 'protected', evidence: ['0x6080', '0x01'] });
    expect(waits).toHaveLength(1);
  });

  it('treats an account with no code as a vault that is not deployed yet', async () => {
    const result = await verifyVault(
      pairOf(reads('0x', '0x')),
      { readCalls: () => calls, verify: () => ({ kind: 'mismatch', field: 'notDeployed' }) },
      config,
    );
    expect(result).toEqual({ kind: 'mismatch', field: 'notDeployed' });
    expect(toHex(new Uint8Array())).toBe('0x');
  });
});

describe('readSafeNonce', () => {
  const nonceReader = (answer: () => Promise<Hex>): ChainReader =>
    fakeReader('https://a.example', {
      call: (to, data) => {
        expect(to).toBe(safe);
        expect(data).toBe(encodeFunctionData({ abi: safeAbi, functionName: 'nonce' }));
        return answer();
      },
    });

  it('returns the nonce when both sources agree', async () => {
    const pair: ReaderPair = [
      nonceReader(() => Promise.resolve(word(7n))),
      nonceReader(() => Promise.resolve(word(7n))),
    ];
    expect(await readSafeNonce(pair, safe)).toBe(7n);
  });

  it('is unavailable when the sources disagree, one fails, or the answer is not a number', async () => {
    const ok = (value: bigint) => nonceReader(() => Promise.resolve(word(value)));
    expect(await readSafeNonce([ok(7n), ok(8n)], safe)).toBeNull();
    expect(
      await readSafeNonce([ok(7n), nonceReader(() => Promise.reject(new Error('down')))], safe),
    ).toBeNull();
    const junk = nonceReader(() => Promise.resolve('0x12'));
    expect(await readSafeNonce([junk, junk], safe)).toBeNull();
  });
});

describe('receipts', () => {
  const hash = `0x${'ab'.repeat(32)}` as const;
  const receiptReader = (
    answer: 'success' | 'reverted' | null | 'throws',
    blockNumber = 7n,
  ): ChainReader =>
    fakeReader('https://a.example', {
      receipt: () =>
        answer === 'throws'
          ? Promise.reject(new Error('down'))
          : Promise.resolve(answer === null ? null : { status: answer, blockNumber, feePaid: 1n }),
    });

  describe('lookReceipt', () => {
    it('is pending until both sources have the receipt', async () => {
      expect(
        await lookReceipt(pairOf(receiptReader('success'), receiptReader(null)), hash),
      ).toEqual({ kind: 'pending' });
      expect(
        await lookReceipt(pairOf(receiptReader('success'), receiptReader('throws')), hash),
      ).toEqual({ kind: 'pending' });
    });

    it('is success with the later block when both say success', async () => {
      expect(
        await lookReceipt(pairOf(receiptReader('success', 7n), receiptReader('success', 9n)), hash),
      ).toEqual({ kind: 'success', blockNumber: 9n });
    });

    it('is reverted only when both sources say reverted', async () => {
      expect(
        await lookReceipt(pairOf(receiptReader('reverted'), receiptReader('reverted')), hash),
      ).toEqual({ kind: 'reverted' });
    });

    it('stays pending while the sources disagree, so one node cannot fail a transaction', async () => {
      expect(
        await lookReceipt(pairOf(receiptReader('success'), receiptReader('reverted')), hash),
      ).toEqual({ kind: 'pending' });
      expect(
        await lookReceipt(pairOf(receiptReader('reverted'), receiptReader('success')), hash),
      ).toEqual({ kind: 'pending' });
    });
  });

  describe('awaitReceipt', () => {
    it('polls with the given pause until both sources answer', async () => {
      let calls = 0;
      const lagging = fakeReader('https://b.example', {
        receipt: () => {
          calls += 1;
          return Promise.resolve(
            calls < 3 ? null : { status: 'success' as const, blockNumber: 5n, feePaid: 1n },
          );
        },
      });
      const pauses: number[] = [];
      const outcome = await awaitReceipt(
        pairOf(receiptReader('success'), lagging),
        hash,
        10,
        (ms) => {
          pauses.push(ms);
          return Promise.resolve();
        },
      );
      expect(outcome).toEqual({ kind: 'success', blockNumber: 7n });
      expect(pauses).toEqual([3_000, 3_000]);
    });

    it('does not end a replacement on one source that says reverted alone', async () => {
      const outcome = await awaitReceipt(
        pairOf(receiptReader('reverted'), receiptReader(null)),
        hash,
        2,
        () => Promise.resolve(),
      );
      expect(outcome).toEqual({ kind: 'pending' });
    });

    it('gives up as pending after the attempts', async () => {
      const outcome = await awaitReceipt(pairOf(receiptReader(null)), hash, 3, () =>
        Promise.resolve(),
      );
      expect(outcome).toEqual({ kind: 'pending' });
    });
  });
});
