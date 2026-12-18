import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../../test/fakes/services';
import { fakeVaultsService, snapshotOf, vaultSummary } from '../../../test/fakes/vaultsService';
import { WalletProvider } from '../../wallet/context';
import { VaultsProvider } from '../context';
import type { VaultsService } from '../service';
import { OwnedVaultScreen } from './OwnedVaultScreen';
import type { OwnedNav } from './useOwnedActions';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

function navMock(): OwnedNav {
  return {
    withdraw: jest.fn(),
    replace: jest.fn(),
    handover: jest.fn(),
    addGuardian: jest.fn(),
    move: jest.fn(),
  };
}

async function setup(service: Partial<VaultsService>, nav = navMock()) {
  await render(
    <WalletProvider services={testServices()}>
      <VaultsProvider service={fakeVaultsService(service)}>
        <OwnedVaultScreen vaultId="a" nav={nav} onBack={jest.fn()} />
      </VaultsProvider>
    </WalletProvider>,
  );
  await act(() => undefined);
  return nav;
}

describe('OwnedVaultScreen', () => {
  it('names the vault and its role in the bar', async () => {
    const vault = vaultSummary({ id: 'a', name: 'Savings' });
    await setup({
      snapshot: () => Promise.resolve({ ok: true, value: snapshotOf({ owned: [vault] }) }),
    });
    expect(screen.getByText('Savings')).toBeOnTheScreen();
    expect(screen.getByText('Owner')).toBeOnTheScreen();
  });

  it('sends the vault to withdraw from its dashboard', async () => {
    const vault = vaultSummary({ id: 'a', name: 'Savings' });
    const nav = await setup({
      snapshot: () => Promise.resolve({ ok: true, value: snapshotOf({ owned: [vault] }) }),
    });
    await fireEvent.press(screen.getByText('Withdraw'));
    expect(nav.withdraw).toHaveBeenCalledWith('a');
  });

  it('runs a due withdrawal through the service and reads the lists again', async () => {
    const executeQueued = jest.fn().mockResolvedValue({ ok: true, value: undefined });
    const snapshot = jest.fn().mockResolvedValue({
      ok: true,
      value: snapshotOf({
        owned: [
          vaultSummary({
            id: 'a',
            status: 'waiting',
            queue: [{ nonce: 7n, value: 1n, to: `0x${'ab'.repeat(20)}`, readyAt: 1 }],
          }),
        ],
      }),
    });
    await setup({ snapshot, executeQueued });
    await fireEvent.press(screen.getByText('Release'));
    await act(() => undefined);
    expect(executeQueued).toHaveBeenCalledWith('a', 7n);
    expect(snapshot.mock.calls.length).toBeGreaterThan(1);
  });

  it('shows a placeholder, not an error, while the first read is still running', async () => {
    await setup({ snapshot: () => new Promise(() => undefined) });
    expect(screen.queryByText("Couldn't load your vaults. Try again.")).toBeNull();
    expect(screen.getByTestId('owned-loading')).toBeOnTheScreen();
  });

  it('offers to try again when the read fails', async () => {
    await setup({ snapshot: () => Promise.resolve({ ok: false, reason: 'unavailable' }) });
    expect(screen.getByText("Couldn't load your vaults. Try again.")).toBeOnTheScreen();
    expect(screen.queryByTestId('owned-loading')).toBeNull();
  });
});
