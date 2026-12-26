import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { fakeReader } from '../../test/fakes/reader';
import { accessWith, testAccount, testServices } from '../../test/fakes/services';
import type { TransferLog } from '../rpc/reader';
import { activityCopy } from '../copy/activity';
import { recordSend, type SentRecord } from '../store/persona';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { useActivity } from './useActivity';

const other = '0x2222222222222222222222222222222222222222';
const usdc = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const incoming: TransferLog = {
  token: usdc,
  from: other,
  to: testAccount.address,
  value: 7_000_000n,
  blockNumber: 500n,
  transactionHash: `0x${'a'.repeat(64)}`,
  logIndex: 0,
};

const node = (logs: TransferLog[], extra = {}) =>
  fakeReader('a', {
    head: () => Promise.resolve({ number: 1000n, timestamp: 1n, baseFeePerGas: 1n }),
    transferLogs: () => Promise.resolve(logs),
    blockTime: () => Promise.resolve(1_700_000_000n),
    transaction: () => Promise.resolve(null),
    receipt: () => Promise.resolve(null),
    transactionCount: () => Promise.resolve(0),
    ...extra,
  });

function wrapper(services: WalletServices) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <WalletProvider services={services}>{children}</WalletProvider>;
  };
}

const pending: SentRecord = {
  hash: `0x${'b'.repeat(64)}`,
  chainId: 11155111,
  from: testAccount.address,
  to: other,
  recipientName: null,
  token: null,
  amount: 1n,
  symbol: 'ETH',
  decimals: 18,
  nonce: 3,
  rawTransaction: '0x02',
  sentAtMs: 1_800_000_000_000 - 60_000,
  kind: 'send',
  replaces: null,
  status: 'pending',
  feePaid: null,
  maxFeePerGas: 1n,
  maxPriorityFeePerGas: 1n,
  gasLimit: 21_000n,
  l1FeeBuffer: 0n,
};

describe('useActivity', () => {
  it('loads received transfers and shows them as ready', async () => {
    const services = testServices({ access: accessWith([node([incoming])]) });
    const { result } = await renderHook(() => useActivity(testAccount.address), {
      wrapper: wrapper(services),
    });
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(result.current.status).toBe('ready');
    expect(result.current.entries.filter((entry) => entry.direction === 'received')).toHaveLength(
      1,
    );
  });

  it('shows what was sent from this install before the chain scan finishes', async () => {
    const services = testServices({ access: accessWith([node([])]) });
    services.persona.set((data) => recordSend(data, pending));
    const { result } = await renderHook(() => useActivity(testAccount.address), {
      wrapper: wrapper(services),
    });
    expect(result.current.entries.map((entry) => entry.hash)).toEqual([pending.hash]);
  });

  it('marks networks that failed so the list can say so', async () => {
    const services = testServices({ access: accessWith([fakeReader('a')]) });
    const { result } = await renderHook(() => useActivity(testAccount.address), {
      wrapper: wrapper(services),
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(result.current.status).toBe('error');
    expect(result.current.failedChains).toContain('Sepolia');
  });

  it('still lists what was sent from this install when no network answers', async () => {
    const services = testServices({ access: accessWith([fakeReader('a')]) });
    services.persona.set((data) => recordSend(data, pending));
    const { result } = await renderHook(() => useActivity(testAccount.address), {
      wrapper: wrapper(services),
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(result.current.status).toBe('ready');
    expect(result.current.failedChains).toContain('Sepolia');
    expect(result.current.entries.map((entry) => entry.hash)).toEqual([pending.hash]);
  });

  it('words a token it cannot name instead of showing a question mark', async () => {
    const unknown = '0x3333333333333333333333333333333333333333';
    const services = testServices({
      access: accessWith([node([{ ...incoming, token: unknown }])]),
    });
    services.persona.set((data) => ({
      ...data,
      tokenChoices: { [`11155111:${unknown.toLowerCase()}`]: 'shown' },
    }));
    const { result } = await renderHook(() => useActivity(testAccount.address), {
      wrapper: wrapper(services),
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const symbols = [...result.current.entries, ...result.current.hidden].map((e) => e.symbol);
    expect(symbols).toContain(activityCopy.unknownToken);
    expect(symbols).not.toContain('?');
  });

  it('confirms a pending send when its receipt shows up', async () => {
    const services = testServices({
      access: accessWith([
        node([], {
          receipt: () => Promise.resolve({ status: 'success', blockNumber: 9n, feePaid: 21n }),
          transactionCount: () => Promise.resolve(4),
        }),
      ]),
    });
    services.persona.set((data) => recordSend(data, pending));
    await renderHook(() => useActivity(testAccount.address), { wrapper: wrapper(services) });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(services.persona.get().sent[0]).toMatchObject({ status: 'confirmed', feePaid: 21n });
  });

  it('keeps a send recorded while the pending ones were being checked', async () => {
    const later: SentRecord = { ...pending, hash: `0x${'c'.repeat(64)}`, nonce: 4 };
    let recorded = false;
    const services = testServices({
      access: accessWith([
        node([], {
          transaction: () => {
            if (!recorded) {
              recorded = true;
              services.persona.set((data) => recordSend(data, later));
            }
            return Promise.resolve(null);
          },
        }),
      ]),
    });
    services.persona.set((data) => recordSend(data, pending));
    // A screen that has not re-rendered yet, as when it is covered by the send flow.
    const unrendered = { ...services.persona, subscribe: () => () => undefined };
    await renderHook(() => useActivity(testAccount.address), {
      wrapper: wrapper({ ...services, persona: unrendered }),
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(recorded).toBe(true);
    expect(services.persona.get().sent.map((entry) => entry.hash)).toEqual([
      later.hash,
      pending.hash,
    ]);
  });

  it('remembers tokens it discovered for the balance list', async () => {
    const junk = '0x3333333333333333333333333333333333333333';
    const services = testServices({
      access: accessWith([
        node([{ ...incoming, token: junk }], {
          tokenMetadata: () => Promise.resolve({ symbol: 'JNK', name: 'Junk', decimals: 18 }),
        }),
      ]),
    });
    await renderHook(() => useActivity(testAccount.address), { wrapper: wrapper(services) });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(services.persona.get().discovered.some((token) => token.symbol === 'JNK')).toBe(true);
  });
});
