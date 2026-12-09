import { encodeAbiParameters, encodeFunctionData, toHex, type Hex } from 'viem';

import { fakeReader } from '../../test/fakes/reader';
import type { ReaderPair } from '../rpc/access';
import type { ChainReader } from '../rpc/reader';
import type { ReadCall, VaultCore } from './core';
import { readDelayState, readItemMeta, readSafeNonce, verifyVault } from './chainRead';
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
    head: () => Promise.resolve({ number: 10n, timestamp: head, baseFeePerGas: 1n }),
    call: (to, data) => {
      expect(to).toBe(delay);
      for (const name of ['txNonce', 'queueNonce', 'txCooldown', 'txExpiration'] as const) {
        if (data === encodeFunctionData({ abi: delayAbi, functionName: name })) {
          return Promise.resolve(word(values[name] ?? 0n));
        }
      }
      return Promise.reject(new Error(`unexpected call ${data}`));
    },
  });
}
const values = { txNonce: 5n, queueNonce: 8n, txCooldown: 172_800n, txExpiration: 604_800n };
const pairOf = (a: ChainReader, b: ChainReader = a): ReaderPair => [a, b];

describe('readDelayState', () => {
  it('reads both nonces, the cooldown, the expiry and the chain clock', async () => {
    expect(await readDelayState(pairOf(delayReader(values)), delay)).toEqual({
      txNonce: 5n,
      queueNonce: 8n,
      cooldown: 172_800n,
      expiration: 604_800n,
      headTimestamp: 1_200_000n,
    });
  });

  it('is unavailable when the two sources disagree', async () => {
    const other = delayReader({ ...values, queueNonce: 9n });
    expect(await readDelayState(pairOf(delayReader(values), other), delay)).toBeNull();
  });

  it('is unavailable when a source fails', async () => {
    const broken = fakeReader('https://b.example');
    expect(await readDelayState(pairOf(delayReader(values), broken), delay)).toBeNull();
  });

  it('is unavailable when the queue is behind the executed count', async () => {
    const odd = delayReader({ ...values, queueNonce: 4n });
    expect(await readDelayState(pairOf(odd), delay)).toBeNull();
  });
});

describe('readItemMeta', () => {
  const hash: Hex = `0x${'ab'.repeat(32)}`;
  const reader = fakeReader('https://a.example', {
    call: (_to, data) =>
      Promise.resolve(
        data === encodeFunctionData({ abi: delayAbi, functionName: 'txHash', args: [6n] })
          ? hash
          : word(1_000_000n),
      ),
  });

  it('reads the stored hash and the time an item was queued', async () => {
    expect(await readItemMeta(pairOf(reader), delay, 6n)).toEqual({
      txHash: hash,
      queuedAt: 1_000_000n,
    });
  });

  it('is null when a source disagrees', async () => {
    const other = fakeReader('https://b.example', { call: () => Promise.resolve(word(1n)) });
    expect(await readItemMeta(pairOf(reader, other), delay, 6n)).toBeNull();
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

  it('hands the core what both sources returned, in order, and says protected only on a pass', async () => {
    const pass = core({ kind: 'protected' });
    const result = await verifyVault(pairOf(reads('0x6080', '0x01')), pass, config);
    expect(result).toEqual({ kind: 'protected' });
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
    );
    expect(result).toEqual({ kind: 'unavailable' });
    expect(pass.verify).not.toHaveBeenCalled();
  });

  it('is unavailable when a read fails, and when the core itself errors', async () => {
    const failing = fakeReader('https://b.example');
    expect(await verifyVault(pairOf(failing), core({ kind: 'protected' }), config)).toEqual({
      kind: 'unavailable',
    });
    expect(
      await verifyVault(pairOf(reads('0x6080', '0x01')), core({ kind: 'error' }), config),
    ).toEqual({ kind: 'unavailable' });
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
