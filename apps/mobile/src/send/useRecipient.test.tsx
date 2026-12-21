import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { fakeReader } from '../../test/fakes/reader';
import { accessWith, testAccount, testServices } from '../../test/fakes/services';
import { chainsForMode } from '../chains/chains';
import { listedTokensFor } from '../tokens/lists';
import { useActiveChain, WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { codeCheckCapMs, codeRetryPausesMs, useRecipient } from './useRecipient';

const other = '0x1111111111111111111111111111111111111111';
const node = (code: `0x${string}` = '0x') =>
  fakeReader('a', { code: () => Promise.resolve(code), ensAddress: () => Promise.resolve(other) });

function wrapper(services: WalletServices) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <WalletProvider services={services}>{children}</WalletProvider>;
  };
}

async function settleAll() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

describe('useRecipient', () => {
  it('stays idle until something is typed', async () => {
    const services = testServices({ access: accessWith([node(), node()]) });
    const { result } = await renderHook(
      () => useRecipient('', [{ name: 'Main', address: testAccount.address, role: 'sender' }]),
      {
        wrapper: wrapper(services),
      },
    );
    expect(result.current.state.kind).toBe('empty');
  });

  it.each(['0x', '0x12', '0xabcdef12', 'sara', `0x${'1'.repeat(39)}`])(
    'stays quiet while "%s" could still become an address',
    async (partial) => {
      const services = testServices({ access: accessWith([node(), node()]) });
      const { result } = await renderHook(() => useRecipient(partial, []), {
        wrapper: wrapper(services),
      });
      expect(result.current.state.kind).toBe('empty');
    },
  );

  it.each(['hello world', '0xZZ1111', `0x${'1'.repeat(41)}`, `0x${'1'.repeat(44)}`])(
    'calls "%s" invalid once it cannot become an address',
    async (typed) => {
      const services = testServices({ access: accessWith([node(), node()]) });
      const { result } = await renderHook(() => useRecipient(typed, []), {
        wrapper: wrapper(services),
      });
      expect(result.current.state.kind).toBe('invalid');
    },
  );

  it('rejects a mixed-case address with a bad checksum as a typo', async () => {
    const services = testServices({ access: accessWith([node(), node()]) });
    const { result } = await renderHook(
      () => useRecipient('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAEd', []),
      { wrapper: wrapper(services) },
    );
    expect(result.current.state.kind).toBe('typo');
  });

  it('marks a plain address as new and allows continuing', async () => {
    const services = testServices({ access: accessWith([node(), node()]) });
    const { result } = await renderHook(() => useRecipient(other, []), {
      wrapper: wrapper(services),
    });
    await settleAll();
    expect(result.current.state).toMatchObject({ kind: 'ready', canContinue: true });
  });

  it('blocks the burn address', async () => {
    const services = testServices({ access: accessWith([node(), node()]) });
    const { result } = await renderHook(
      () => useRecipient('0x0000000000000000000000000000000000000000', []),
      { wrapper: wrapper(services) },
    );
    await settleAll();
    expect(result.current.state).toMatchObject({ kind: 'ready', canContinue: false });
  });

  it('resolves a name through two sources', async () => {
    const services = testServices({ access: accessWith([node(), node()]) });
    const { result } = await renderHook(() => useRecipient('alice.eth', []), {
      wrapper: wrapper(services),
    });
    await settleAll();
    expect(result.current.state).toMatchObject({ kind: 'ready', name: 'alice.eth' });
  });

  describe('when a source of the code check fails', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });
    const wait = (ms: number) =>
      act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
      });
    const allPauses = codeRetryPausesMs.reduce((sum, pause) => sum + pause, 0);

    it('cannot continue once every try has failed, and says so only then', async () => {
      const services = testServices({ access: accessWith([]) });
      const { result } = await renderHook(() => useRecipient(other, []), {
        wrapper: wrapper(services),
      });
      await wait(allPauses - 1);
      expect(result.current.state.kind).toBe('looking-up');
      await wait(1);
      expect(result.current.state).toMatchObject({ kind: 'ready', canContinue: false });
    });

    it('asks again after a short pause and carries on when the second try answers', async () => {
      let calls = 0;
      const flaky = fakeReader('a', {
        code: () => {
          calls += 1;
          return calls === 1 ? Promise.reject(new Error('timeout')) : Promise.resolve('0x');
        },
      });
      const services = testServices({ access: accessWith([flaky, node()]) });
      const { result } = await renderHook(() => useRecipient(other, []), {
        wrapper: wrapper(services),
      });
      await wait(0);
      expect(result.current.state.kind).toBe('looking-up');
      await wait(codeRetryPausesMs[0]);
      expect(calls).toBe(2);
      expect(result.current.state).toMatchObject({ kind: 'ready', canContinue: true });
    });

    it('does not retry two sources that answered differently', async () => {
      let calls = 0;
      const counted = fakeReader('a', {
        code: () => {
          calls += 1;
          return Promise.resolve('0x');
        },
      });
      const other2 = fakeReader('b', { code: () => Promise.resolve('0x6001') });
      const services = testServices({ access: accessWith([counted, other2]) });
      const { result } = await renderHook(() => useRecipient(other, []), {
        wrapper: wrapper(services),
      });
      await wait(allPauses);
      expect(calls).toBe(1);
      expect(result.current.state).toMatchObject({ kind: 'ready', canContinue: true });
    });

    it('asks again from the start when the person retries in place', async () => {
      let up = false;
      const sometimes = fakeReader('a', {
        code: () => (up ? Promise.resolve('0x') : Promise.reject(new Error('timeout'))),
      });
      const services = testServices({ access: accessWith([sometimes, sometimes]) });
      const { result } = await renderHook(() => useRecipient(other, []), {
        wrapper: wrapper(services),
      });
      await wait(allPauses);
      expect(result.current.state).toMatchObject({ kind: 'ready', canContinue: false });
      up = true;
      await act(async () => {
        result.current.recheck();
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(result.current.state).toMatchObject({ kind: 'ready', canContinue: true });
    });
  });

  it('blocks a send to the contract of a token on the list for the chain', async () => {
    const services = testServices({ access: accessWith([node(), node()]) });
    const { result } = await renderHook(
      () => ({
        chainId: useActiveChain().id,
        recipient: useRecipient(listedTokensFor(11155111)[0]?.address ?? other, []),
      }),
      { wrapper: wrapper(services) },
    );
    await settleAll();
    expect(result.current.chainId).toBe(11155111);
    expect(result.current.recipient.state).toMatchObject({
      kind: 'ready',
      status: { kind: 'blocked', reason: 'token-contract' },
      canContinue: false,
    });
  });

  it('blocks a send to the contract of the selected token even when it is not listed', async () => {
    const services = testServices({ access: accessWith([node(), node()]) });
    const { result } = await renderHook(() => useRecipient(other, [], other), {
      wrapper: wrapper(services),
    });
    await settleAll();
    expect(result.current.state).toMatchObject({
      kind: 'ready',
      status: { kind: 'blocked', reason: 'token-contract' },
    });
  });

  describe('a check that does not finish', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    const hanging = () =>
      fakeReader('a', { code: () => new Promise<`0x${string}`>(() => undefined) });

    it('keeps showing the checking state while a retry runs and keeps Continue off', async () => {
      const services = testServices({ access: accessWith([hanging(), hanging()]) });
      const { result } = await renderHook(() => useRecipient(other, []), {
        wrapper: wrapper(services),
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(codeCheckCapMs);
      });
      expect(result.current.state).toMatchObject({ kind: 'ready', canContinue: false });
      await act(async () => {
        result.current.recheck();
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(result.current.state).toEqual({ kind: 'looking-up' });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(codeCheckCapMs - 1);
      });
      expect(result.current.state).toEqual({ kind: 'looking-up' });
    });

    it('gives up after the cap and brings the failure back', async () => {
      const services = testServices({ access: accessWith([hanging(), hanging()]) });
      const { result } = await renderHook(() => useRecipient(other, []), {
        wrapper: wrapper(services),
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(codeCheckCapMs - 1);
      });
      expect(result.current.state).toEqual({ kind: 'looking-up' });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1);
      });
      expect(result.current.state).toMatchObject({ kind: 'ready', canContinue: false });
    });

    it('ignores Try again while a check is running', async () => {
      let calls = 0;
      const counted = fakeReader('a', {
        code: () => {
          calls += 1;
          return new Promise<`0x${string}`>(() => undefined);
        },
      });
      const services = testServices({ access: accessWith([counted, counted]) });
      const { result } = await renderHook(() => useRecipient(other, []), {
        wrapper: wrapper(services),
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      const before = calls;
      await act(() => {
        result.current.recheck();
        result.current.recheck();
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(calls).toBe(before);
    });
  });

  describe('for the asset and network it was asked about', () => {
    it('says its answer is current only for the token and network it was worked out for', async () => {
      let hold = false;
      const gated = fakeReader('a', {
        code: () => (hold ? new Promise<`0x${string}`>(() => undefined) : Promise.resolve('0x')),
      });
      const services = testServices({ access: accessWith([gated, gated]) });
      const { result, rerender } = await renderHook(
        ({ token }: { token: string | null }) => useRecipient(other, [], token),
        { wrapper: wrapper(services), initialProps: { token: null as string | null } },
      );
      await settleAll();
      expect(result.current.current).toBe(true);
      // The very render that carries a new token already says the old answer no longer applies.
      hold = true;
      await rerender({ token: other });
      expect(result.current.current).toBe(false);
      expect(result.current.state.kind).toBe('looking-up');
    });

    it('works the recipient out on the network it is given, not the active one', async () => {
      const seen: number[] = [];
      const access = {
        ...accessWith([node(), node()]),
        signingPair: (chain: { id: number }) => {
          seen.push(chain.id);
          return [node(), node()] as const;
        },
      };
      const services = testServices({ access });
      const target = chainsForMode('testnet').find((chain) => chain.id === 84532);
      if (target === undefined) throw new Error('missing');
      await renderHook(() => useRecipient(other, [], null, target), { wrapper: wrapper(services) });
      await settleAll();
      expect(seen).toContain(84532);
    });
  });
});
