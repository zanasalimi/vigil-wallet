import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { testServices } from '../../test/fakes/services';
import { walletIdOf } from '../../test/fakes/wallets';
import type { WalletsChanged } from '../../modules/signer';
import type { SessionSummary } from '../walletconnect/manager';
import { WalletProvider } from './context';
import { useGuardianNotice } from './useGuardianNotice';

const session = (walletId: number | null): SessionSummary => ({
  topic: 't',
  domain: 'app.example.org',
  account: '0x0000000000000000000000000000000000000001',
  walletId: walletId === null ? null : walletIdOf(walletId),
  verified: false,
  chains: [11155111],
  connectedAt: 1,
  lastUsedAt: 1,
});

function mount(sessions: SessionSummary[] = []) {
  const services = testServices();
  const ended: number[] = [];
  jest.spyOn(services.walletConnect, 'sessions').mockReturnValue(sessions);
  jest.spyOn(services.walletConnect, 'endSessionsFor').mockImplementation((id) => {
    ended.push(id);
    return Promise.resolve();
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WalletProvider services={services}>{children}</WalletProvider>
  );
  const view = renderHook(
    (props: { dropped: WalletsChanged['dropped'] }) => useGuardianNotice(props.dropped),
    { wrapper, initialProps: { dropped: [] } },
  );
  return { services, ended, view };
}

const dropped: WalletsChanged['dropped'] = [{ id: walletIdOf(1), name: 'Savings' }];

describe('useGuardianNotice', () => {
  it('says nothing while no wallet became a guardian account', async () => {
    const { view } = mount();
    expect((await view).result.current.notice).toBeNull();
  });

  it("says it once, remembers it, and ends the wallet's connected apps", async () => {
    const { services, ended, view } = mount([session(1)]);
    const { rerender, result } = await view;
    await rerender({ dropped });
    expect(result.current.notice).toEqual({ name: 'Savings', sessionsEnded: true });
    expect(ended).toEqual([walletIdOf(1)]);
    expect(services.persona.get().guardianNoticeSeen).toEqual([walletIdOf(1)]);
    await act(() => {
      result.current.dismiss();
    });
    expect(result.current.notice).toBeNull();
    // The same wallet reported again on a later change is not announced again.
    await rerender({ dropped: [...dropped] });
    expect(result.current.notice).toBeNull();
  });

  it('leaves out the line about apps when none were connected', async () => {
    const { view } = mount([session(2)]);
    const { rerender, result } = await view;
    await rerender({ dropped });
    expect(result.current.notice).toEqual({ name: 'Savings', sessionsEnded: false });
  });
});
