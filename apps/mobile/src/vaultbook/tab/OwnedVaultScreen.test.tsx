import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { slowOpTimeouts, stuckAfterMs } from '../../components/slowOp';
import { theme } from '../../theme';
import { vaultTabCopy } from '../../copy/vaults';
import { applyDrafts } from '../../alerts/state';
import { emptyAlerts } from '../../alerts/types';
import { testServices } from '../../../test/fakes/services';
import { fakeVault } from '../../../test/fakes/vault';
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
    deposit: jest.fn(),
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
        <OwnedVaultScreen vaultId="a" nav={nav} onBack={jest.fn()} onOpenAlert={jest.fn()} />
      </VaultsProvider>
    </WalletProvider>,
  );
  await act(() => undefined);
  return nav;
}

describe('OwnedVaultScreen alert and list data', () => {
  const safe = '0x00000000000000000000000000000000000000aa';
  const services = () => {
    const wallet = testServices();
    wallet.persona.set((persona) => ({
      ...persona,
      alerts: applyDrafts(
        emptyAlerts,
        [
          {
            key: `vault_config_changed|84532|${safe}|1`,
            kind: 'vault_config_changed',
            level: 'caution',
            chainId: 84532,
            address: safe,
            role: 'vault',
            nonce: '1',
            flagId: '1',
            blockNumber: 1n,
            facts: {},
            count: 1,
          },
        ],
        wallet.clock.now,
      ).data,
    }));
    return wallet;
  };
  const service = () =>
    fakeVaultsService({
      snapshot: () =>
        Promise.resolve({
          ok: true,
          value: snapshotOf({ owned: [vaultSummary({ id: 'a', key: { chainId: 84532n, safe } })] }),
        }),
    });

  it('says the settings changed when the list card does, and opens that alert', async () => {
    const onOpenAlert = jest.fn();
    await render(
      <WalletProvider services={services()}>
        <VaultsProvider service={service()}>
          <OwnedVaultScreen
            vaultId="a"
            nav={navMock()}
            onBack={jest.fn()}
            onOpenAlert={onOpenAlert}
          />
        </VaultsProvider>
      </WalletProvider>,
    );
    await act(() => undefined);
    await fireEvent.press(screen.getByText('View'));
    expect(onOpenAlert).toHaveBeenCalledWith(`vault_config_changed|84532|${safe}|1`);
  });

  it('draws at once from what the list already read, with no skeleton', async () => {
    let reads = 0;
    const shared = fakeVaultsService({
      snapshot: () => {
        reads += 1;
        return reads === 1
          ? Promise.resolve({
              ok: true as const,
              value: snapshotOf({
                owned: [vaultSummary({ id: 'a', key: { chainId: 84532n, safe } })],
              }),
            })
          : new Promise<never>(() => undefined);
      },
    });
    const wallet = services();
    const open = () => (
      <WalletProvider services={wallet}>
        <VaultsProvider service={shared}>
          <OwnedVaultScreen
            vaultId="a"
            nav={navMock()}
            onBack={jest.fn()}
            onOpenAlert={jest.fn()}
          />
        </VaultsProvider>
      </WalletProvider>
    );
    const list = await render(open());
    await act(() => undefined);
    await list.unmount();
    await render(open());
    expect(screen.queryByTestId('owned-loading')).toBeNull();
    expect(screen.getByTestId('vault-dashboard')).toBeOnTheScreen();
  });
});

describe('OwnedVaultScreen capture', () => {
  it('blocks screenshots while the owner actions are on screen', async () => {
    const vault = fakeVault();
    const view = await render(
      <WalletProvider services={testServices({ vault })}>
        <VaultsProvider service={fakeVaultsService({})}>
          <OwnedVaultScreen
            vaultId="a"
            nav={navMock()}
            onBack={jest.fn()}
            onOpenAlert={jest.fn()}
          />
        </VaultsProvider>
      </WalletProvider>,
    );
    expect(vault.calls).toContain('setScreenSecure:true');
    await view.unmount();
    expect(vault.calls).toContain('setScreenSecure:false');
  });
});

const never = () => new Promise<never>(() => undefined);

describe('OwnedVaultScreen while the read is slow', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('is titled from the first frame, before it knows the vault name', async () => {
    await setup({ snapshot: never });
    expect(screen.getByText(vaultTabCopy.title)).toBeOnTheScreen();
  });

  it('says it is taking a while after 10 seconds and offers Try again', async () => {
    jest.useFakeTimers();
    await setup({ snapshot: never });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(stuckAfterMs + 500);
    });
    expect(screen.getByText(vaultTabCopy.slow.stuck)).toBeOnTheScreen();
    expect(screen.getByTestId('progress-line-mark')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: vaultTabCopy.slow.tryAgain })).toHaveStyle({
      backgroundColor: theme.color.action.secondary,
    });
  });

  it('ends in the error state with a retry instead of waiting forever', async () => {
    jest.useFakeTimers();
    const snapshot = jest.fn(never);
    await setup({ snapshot });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(slowOpTimeouts.chainRead + 1000);
    });
    expect(screen.queryByTestId('owned-loading')).toBeNull();
    expect(screen.getByText(vaultTabCopy.loadErrorOne.title)).toBeOnTheScreen();
    const before = snapshot.mock.calls.length;
    await fireEvent.press(screen.getByText(vaultTabCopy.slow.tryAgain));
    expect(snapshot.mock.calls.length).toBeGreaterThan(before);
    expect(screen.getByTestId('owned-loading')).toBeOnTheScreen();
  });
});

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

  it('shows the vault address to send funds to from the Deposit row', async () => {
    const vault = vaultSummary({ id: 'a', name: 'Savings' });
    const nav = await setup({
      snapshot: () => Promise.resolve({ ok: true, value: snapshotOf({ owned: [vault] }) }),
    });
    await fireEvent.press(screen.getByText('Deposit'));
    expect(nav.deposit).toHaveBeenCalledWith(vault.key.safe);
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
    expect(screen.queryByText(vaultTabCopy.loadErrorOne.title)).toBeNull();
    expect(screen.getByTestId('owned-loading')).toBeOnTheScreen();
  });

  it('offers to try again when the read fails', async () => {
    await setup({ snapshot: () => Promise.resolve({ ok: false, reason: 'unavailable' }) });
    expect(screen.getByText(vaultTabCopy.loadErrorOne.title)).toBeOnTheScreen();
    expect(screen.queryByText(vaultTabCopy.loadError.title)).toBeNull();
    expect(screen.queryByTestId('owned-loading')).toBeNull();
  });

  it('keeps the vault name in the bar when a later read fails', async () => {
    const vault = vaultSummary({ id: 'a', name: 'Savings' });
    let notify: () => void = () => undefined;
    const snapshot = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, value: snapshotOf({ owned: [vault] }) })
      .mockResolvedValue({ ok: false, reason: 'unavailable' });
    await setup({
      snapshot,
      subscribe: (listener) => {
        notify = listener;
        return () => undefined;
      },
    });
    await act(() => {
      notify();
    });
    expect(screen.getByTestId('owned-error')).toBeOnTheScreen();
    expect(screen.getByText('Savings')).toBeOnTheScreen();
  });
});
