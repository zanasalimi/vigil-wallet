import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';

import { testServices } from '../../../test/fakes/services';
import { fakeVaultsService, snapshotOf, vaultSummary } from '../../../test/fakes/vaultsService';
import { WalletProvider } from '../../wallet/context';
import { VaultsProvider } from '../context';
import type { VaultsService } from '../service';
import { WithdrawScreen } from './WithdrawScreen';

const to = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';

function setup(over: Partial<VaultsService> = {}) {
  const onClose = jest.fn();
  const service = fakeVaultsService({
    snapshot: () =>
      Promise.resolve({
        ok: true,
        value: snapshotOf({ owned: [vaultSummary({ id: 'aa', peerName: 'Sam' })] }),
      }),
    quoteWithdraw: (_vault, _value, _to, early) =>
      Promise.resolve({
        ok: true,
        value: {
          feeWei: early ? 0n : 10n ** 12n,
          hours: 48,
          readyAt: 1,
          needsGuardianFrame: early,
          early,
        },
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
            permission="granted"
            onRequestPermission={jest.fn()}
            renderCamera={() => <Text>camera</Text>}
            readText={() => Promise.resolve('')}
            onShare={jest.fn()}
            onReceive={jest.fn()}
            onClose={onClose}
          />
        </VaultsProvider>
      </WalletProvider>
    ),
  };
}

describe('WithdrawScreen', () => {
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
      expect(screen.getByText('Takes 48 h')).toBeOnTheScreen();
    });
    expect(startWithdraw).not.toHaveBeenCalled();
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

  it('releases now: shows the request, takes the pasted answer and says it is sent', async () => {
    const startEarlyRelease = jest.fn(() =>
      Promise.resolve({
        ok: true,
        value: { parts: ['vgp1:1/1:REQ'], expiresAt: 2_000_000_000 },
      } as const),
    );
    const finishEarlyRelease = jest.fn(() =>
      Promise.resolve({ ok: true, value: undefined } as const),
    );
    const { ui } = setup({ startEarlyRelease, finishEarlyRelease });
    await render(ui);
    await fireEvent.press(await screen.findByRole('button', { name: '1' }));
    await fireEvent.press(screen.getByText('Review'));
    await fireEvent.press(await screen.findByText('Release now with your guardian'));
    expect(await screen.findByTestId('early-show')).toBeOnTheScreen();
    expect(startEarlyRelease).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('early-next'));
    await fireEvent.changeText(screen.getByTestId('early-answer-paste'), 'vgp1:1/1:ANS');
    await fireEvent.press(screen.getByTestId('early-answer-paste-submit'));
    expect(await screen.findByText('Sent')).toBeOnTheScreen();
    expect(finishEarlyRelease).toHaveBeenCalledWith(['vgp1:1/1:ANS']);
  });

  it('keeps the request open when the scanned answer is not for it', async () => {
    const startEarlyRelease = jest.fn(() =>
      Promise.resolve({
        ok: true,
        value: { parts: ['vgp1:1/1:REQ'], expiresAt: 2_000_000_000 },
      } as const),
    );
    const finishEarlyRelease = jest.fn(() =>
      Promise.resolve({ ok: false, reason: 'invalid' } as const),
    );
    const { ui } = setup({ startEarlyRelease, finishEarlyRelease });
    await render(ui);
    await fireEvent.press(await screen.findByRole('button', { name: '1' }));
    await fireEvent.press(screen.getByText('Review'));
    await fireEvent.press(await screen.findByText('Release now with your guardian'));
    await fireEvent.press(await screen.findByTestId('early-next'));
    await fireEvent.changeText(screen.getByTestId('early-answer-paste'), 'vgp1:1/1:BAD');
    await fireEvent.press(screen.getByTestId('early-answer-paste-submit'));
    expect(await screen.findByRole('alert')).toBeOnTheScreen();
    expect(screen.getByTestId('early-scan')).toBeOnTheScreen();
    expect(startEarlyRelease).toHaveBeenCalledTimes(1);
  });

  it('shows why the request could not be made and tries again', async () => {
    const startEarlyRelease = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, reason: 'offline' })
      .mockResolvedValueOnce({
        ok: true,
        value: { parts: ['vgp1:1/1:REQ'], expiresAt: 2_000_000_000 },
      });
    const { ui } = setup({ startEarlyRelease });
    await render(ui);
    await fireEvent.press(await screen.findByRole('button', { name: '1' }));
    await fireEvent.press(screen.getByText('Review'));
    await fireEvent.press(await screen.findByText('Release now with your guardian'));
    expect(await screen.findByTestId('early-failed')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Try again'));
    expect(await screen.findByTestId('early-show')).toBeOnTheScreen();
    expect(startEarlyRelease).toHaveBeenCalledTimes(2);
  });
});
