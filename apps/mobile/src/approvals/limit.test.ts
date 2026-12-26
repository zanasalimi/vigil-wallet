import { keccak256 } from 'viem';

import { fakeReader } from '../../test/fakes/reader';
import { fakeSigner } from '../../test/fakes/signer';
import { accessWith, testAccount } from '../../test/fakes/services';
import { chainById } from '../chains/chains';
import type { ChainReader } from '../rpc/reader';
import type { SigningOutcome } from '../signing/signer';
import { emptyPersona } from '../store/persona';
import { createStore } from '../store/store';
import { executeLimit, type LimitBuilder } from './limit';
import type { RevokeDeps } from './revoke';
import type { ApprovalRecord } from './types';

const token = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const spender = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const chain = chainById(11155111);
const gwei = 10n ** 9n;
const record: ApprovalRecord = {
  token,
  spender,
  standard: 'erc20',
  amount: 2n ** 256n - 1n,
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

function build(outcome: SigningOutcome, limit?: LimitBuilder) {
  const signer = fakeSigner(outcome, [testAccount]);
  const persona = createStore(emptyPersona);
  const deps: RevokeDeps & { limit: LimitBuilder } = {
    access: accessWith([node('a'), node('b')]),
    signer,
    builder: { build: () => null, invalidatePermits: () => null },
    limit: limit ?? { build: () => ({ to: token, data: '0x095ea7b3' }) },
    persona,
    nowMs: () => 7000,
    sleep: () => Promise.resolve(),
  };
  return { deps, signer, persona };
}

const input = {
  chain,
  from: testAccount.address,
  walletId: testAccount.walletId,
  record,
  symbol: 'TKN',
  decimals: 6,
};

describe('executeLimit', () => {
  it('has the core build approve(spender, amount) for the exact integer asked for', async () => {
    const asked: bigint[] = [];
    const { deps } = build(
      { kind: 'signed', rawTransaction: '0x02' },
      {
        build: (_chain, _record, amount) => {
          asked.push(amount);
          return { to: token, data: '0x095ea7b3' };
        },
      },
    );
    const result = await executeLimit(deps, { ...input, amount: 500_000_000n });
    expect(result.kind).toBe('sent');
    expect(asked).toEqual([500_000_000n]);
  });

  it('hands the call to the signer sheet and records a limited grant once it is sent', async () => {
    const { deps, signer, persona } = build({ kind: 'signed', rawTransaction: '0x02' });
    await executeLimit(deps, { ...input, amount: 500_000_000n });
    expect(signer.requests).toHaveLength(1);
    // The sheet is shown the core's calldata untouched, exactly as a revoke is.
    expect(signer.requests[0]?.unsignedTransaction).toContain('095ea7b3');
    expect(signer.requests[0]?.unsignedTransaction.toLowerCase()).toContain(
      token.slice(2).toLowerCase(),
    );
    expect(persona.get().sent).toHaveLength(0);
    expect(persona.get().approvalLog[0]).toMatchObject({
      outcome: 'granted',
      token,
      spender,
      amount: 500_000_000n,
      limited: true,
      symbol: 'TKN',
      decimals: 6,
      status: 'pending',
      atMs: 7000,
    });
  });

  it('records nothing when the sheet is declined', async () => {
    const { deps, persona } = build({ kind: 'cancelled' });
    const result = await executeLimit(deps, { ...input, amount: 1n });
    expect(result.kind).toBe('cancelled');
    expect(persona.get().approvalLog).toHaveLength(0);
  });

  it('refuses a zero amount, which would be a revoke, and sends nothing', async () => {
    const { deps, signer } = build({ kind: 'signed', rawTransaction: '0x02' });
    expect((await executeLimit(deps, { ...input, amount: 0n })).kind).toBe('unavailable');
    expect(signer.requests).toHaveLength(0);
  });

  it('is unavailable when the core refuses to build the call', async () => {
    const { deps, signer } = build(
      { kind: 'signed', rawTransaction: '0x02' },
      { build: () => null },
    );
    expect((await executeLimit(deps, { ...input, amount: 5n })).kind).toBe('unavailable');
    expect(signer.requests).toHaveLength(0);
  });

  it('only limits a plain ERC-20 approval', async () => {
    const { deps, signer } = build({ kind: 'signed', rawTransaction: '0x02' });
    const result = await executeLimit(deps, {
      ...input,
      record: { ...record, standard: 'permit2' },
      amount: 5n,
    });
    expect(result.kind).toBe('unavailable');
    expect(signer.requests).toHaveLength(0);
  });
});
