import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { fakeReader } from '../../test/fakes/reader';
import { accessWith, testAccount, testServices } from '../../test/fakes/services';
import { listedTokensFor } from '../tokens/lists';
import { useActiveChain, WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { useRecipient } from './useRecipient';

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

  it('cannot continue while the recipient code cannot be read', async () => {
    const services = testServices({ access: accessWith([]) });
    const { result } = await renderHook(() => useRecipient(other, []), {
      wrapper: wrapper(services),
    });
    await settleAll();
    expect(result.current.state).toMatchObject({ kind: 'ready', canContinue: false });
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
});
