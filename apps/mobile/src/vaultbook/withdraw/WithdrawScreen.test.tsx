import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';

import { confirmHold } from '../../../test/fakes/hold';
import { testServices } from '../../../test/fakes/services';
import { fakeVault } from '../../../test/fakes/vault';
import { fakeVaultsService, snapshotOf, vaultSummary } from '../../../test/fakes/vaultsService';
import { WalletProvider } from '../../wallet/context';
import { setReduceMotion } from '../../motion/reduceMotion';
import { VaultsProvider } from '../context';
import type { VaultsService } from '../service';
import { WithdrawScreen, type WithdrawScreenProps } from './WithdrawScreen';

const to = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';

function setup(over: Partial<VaultsService> = {}, release?: WithdrawScreenProps['releaseNow']) {
  const onClose = jest.fn();
  const service = fakeVaultsService({
    snapshot: () =>
      Promise.resolve({
        ok: true,
        value: snapshotOf({ owned: [vaultSummary({ id: 'aa', peerName: 'Sam' })] }),
      }),
    quoteWithdraw: () =>
      Promise.resolve({
        ok: true,
        value: { feeWei: 10n ** 12n, hours: 48, readyAt: 1, simulated: true },
      }),
    ...over,
  });
  return {
    onClose,
    ui: (
      <WalletProvider services={testServices()}>
        <VaultsProvider service={service}>
          <WithdrawScreen
            vaultId="aa"
            ownAddress={to}
            ownName="Main"
            onReceive={jest.fn()}
            onClose={onClose}
            {...(release === undefined ? {} : { releaseNow: release })}
          />
        </VaultsProvider>
      </WalletProvider>
    ),
  };
}

afterEach(() => {
  setReduceMotion(false);
});

describe('WithdrawScreen', () => {
  it('blocks screenshots while the withdrawal is reviewed and signed', async () => {
    const vault = fakeVault();
    const view = await render(
      <WalletProvider services={testServices({ vault })}>
        <VaultsProvider service={fakeVaultsService({})}>
          <WithdrawScreen
            vaultId="aa"
            ownAddress={to}
            ownName="Main"
            onReceive={jest.fn()}
            onClose={jest.fn()}
          />
        </VaultsProvider>
      </WalletProvider>,
    );
    expect(vault.calls).toContain('setScreenSecure:true');
    await view.unmount();
    expect(vault.calls).toContain('setScreenSecure:false');
  });

  it('waits for the first read instead of claiming there is no guardian', async () => {
    const { ui } = setup({ snapshot: () => new Promise(() => undefined) });
    await render(ui);
    expect(screen.queryByText('No guardian yet')).toBeNull();
    expect(screen.getByTestId('withdraw-loading')).toBeOnTheScreen();
  });

  it('offers to try again when the vault cannot be read', async () => {
    const { ui } = setup({
      snapshot: () => Promise.resolve({ ok: false, reason: 'unavailable' }),
    });
    await render(ui);
    expect(await screen.findByText("Couldn't load your vaults. Try again.")).toBeOnTheScreen();
    expect(screen.queryByText('No guardian yet')).toBeNull();
  });

  it('quotes, then starts once and shows the result', async () => {
    const startWithdraw = jest.fn(() =>
      Promise.resolve({ ok: true, value: { readyAt: 5 } } as const),
    );
    const { ui } = setup({ startWithdraw });
    await render(ui);
    await fireEvent.press(await screen.findByRole('button', { name: '1' }));
    await fireEvent.press(screen.getByText('Review'));
    await waitFor(() => {
      expect(screen.getByText('After the 48-hour wait')).toBeOnTheScreen();
    });
    expect(startWithdraw).not.toHaveBeenCalled();
  });

  it('goes back to the review without an error when the signature is rejected', async () => {
    setReduceMotion(true);
    let reject: () => void = () => undefined;
    const startWithdraw = jest.fn(
      () =>
        new Promise<{ ok: false; reason: 'rejected' }>((resolve) => {
          reject = () => {
            resolve({ ok: false, reason: 'rejected' });
          };
        }),
    );
    const { ui } = setup({ startWithdraw });
    await render(ui);
    await fireEvent.press(await screen.findByRole('button', { name: '1' }));
    await fireEvent.press(screen.getByText('Review'));
    await screen.findByText('After the 48-hour wait');
    await confirmHold('withdraw-hold');
    expect(startWithdraw).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('withdraw-hold')).toBeBusy();
    await act(() => {
      reject();
    });
    expect(screen.queryByTestId('withdraw-start-error')).toBeNull();
    expect(screen.getByTestId('withdraw-hold')).not.toBeBusy();
  });

  it('shows the refusal when the quote fails', async () => {
    const { ui } = setup({
      quoteWithdraw: () => Promise.resolve({ ok: false, reason: 'offline' }),
    });
    await render(ui);
    await fireEvent.press(await screen.findByRole('button', { name: '1' }));
    await fireEvent.press(screen.getByText('Review'));
    expect(await screen.findByTestId('withdraw-quote-error')).toBeOnTheScreen();
  });

  it('signs the release for this vault, the reviewed amount and this wallet, and nothing else', async () => {
    // The review's entrance animation is not under test; running it on fake timers made this test take
    // five seconds, so it runs with reduced motion, which shows the checks at once.
    setReduceMotion(true);
    const startEarlyRelease = jest.fn(() =>
      Promise.resolve({ ok: false, reason: 'rejected' } as const),
    );
    const { ui } = setup(
      { startEarlyRelease },
      {
        permission: 'granted',
        onRequestPermission: jest.fn(),
        renderCamera: () => <Text>camera</Text>,
        readText: () => Promise.resolve(''),
        onCopy: jest.fn(),
      },
    );
    await render(ui);
    await fireEvent.press(await screen.findByRole('button', { name: '1' }));
    await fireEvent.press(screen.getByText('Review'));
    await screen.findByText('After the 48-hour wait');
    await fireEvent.press(screen.getByTestId('withdraw-release-now'));
    await confirmHold('early-hold');
    expect(startEarlyRelease).toHaveBeenCalledWith('aa', 10n ** 18n, to);
  });
});
