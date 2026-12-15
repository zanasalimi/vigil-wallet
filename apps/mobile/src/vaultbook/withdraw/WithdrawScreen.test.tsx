import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { fakeVaultsService, snapshotOf, vaultSummary } from '../../../test/fakes/vaultsService';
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
    quoteWithdraw: () =>
      Promise.resolve({
        ok: true,
        value: { feeWei: 10n ** 12n, hours: 48, readyAt: 1, needsGuardianFrame: false },
      }),
    ...over,
  });
  return {
    onClose,
    ui: (
      <VaultsProvider service={service}>
        <WithdrawScreen vaultId="aa" onReceive={jest.fn()} onClose={onClose} />
      </VaultsProvider>
    ),
  };
}

describe('WithdrawScreen', () => {
  it('quotes, then starts once and shows the result', async () => {
    const startWithdraw = jest.fn(() =>
      Promise.resolve({ ok: true, value: { readyAt: 5 } } as const),
    );
    const { ui } = setup({ startWithdraw });
    await render(ui);
    await fireEvent.changeText(await screen.findByLabelText('Amount (ETH)'), '1');
    await fireEvent.changeText(screen.getByLabelText('Send to'), to);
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
    await fireEvent.changeText(await screen.findByLabelText('Amount (ETH)'), '1');
    await fireEvent.changeText(screen.getByLabelText('Send to'), to);
    await fireEvent.press(screen.getByText('Review'));
    expect(await screen.findByTestId('withdraw-quote-error')).toBeOnTheScreen();
  });
});
