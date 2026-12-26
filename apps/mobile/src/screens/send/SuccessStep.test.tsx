import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { haptic } from '../../components/haptics';
import { SuccessStep, sendingLateAfterMs, type SuccessStepProps } from './SuccessStep';

jest.mock('../../components/haptics', () => ({ haptic: jest.fn() }));
jest.mock('../../components/useReducedMotion', () => ({
  useReducedMotion: () => false,
  useScreenReaderEnabled: () => false,
}));

function setup(props: Partial<SuccessStepProps> = {}) {
  const handlers = { onDone: jest.fn(), onRetry: jest.fn() };
  return {
    handlers,
    view: (
      <SuccessStep
        view={{ kind: 'sent' }}
        amount="0.2500 ETH"
        fiat="$184.31"
        to="Ana"
        from="Main"
        networkName="Sepolia"
        chainId={11155111}
        fee={{
          headline: 'about $0.03',
          exact: 'up to 0.0000252 ETH',
          row: 'about $0.03',
          rowDetail: 'up to 0.0000252 ETH',
          both: 'about $0.03 (up to 0.0000252 ETH)',
        }}
        {...handlers}
        {...props}
      />
    ),
  };
}

describe('SuccessStep while sending', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('says Sending with the amount and nothing else while the wait is short', async () => {
    await render(setup({ view: { kind: 'sending' }, phase: 'working' }).view);
    expect(screen.getByTestId('send-sending')).toBeOnTheScreen();
    expect(screen.getByText('Sending…')).toBeOnTheScreen();
    expect(screen.queryByTestId('sent-done')).toBeNull();
    expect(screen.queryByTestId('progress-line')).toBeNull();
  });

  it('words the wait at two seconds, again at five and gives next steps at ten', async () => {
    jest.useFakeTimers();
    const onKeepWaiting = jest.fn();
    const onCheckLater = jest.fn();
    const props = { view: { kind: 'sending' } as const, onKeepWaiting, onCheckLater };
    const view = await render(setup({ ...props, phase: 'explain' }).view);
    expect(screen.getAllByText('Sending…')).toHaveLength(2);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(sendingLateAfterMs);
    });
    expect(screen.getByText('Waiting for the network…')).toBeOnTheScreen();
    await view.rerender(setup({ ...props, phase: 'stuck' }).view);
    expect(screen.getByText("Still trying. Your funds haven't moved yet.")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Keep waiting'));
    await fireEvent.press(screen.getByText('Check later in activity'));
    expect(onKeepWaiting).toHaveBeenCalledTimes(1);
    expect(onCheckLater).toHaveBeenCalledTimes(1);
  });
});

describe('SuccessStep', () => {
  it('says it is on its way with the amount, the recipient and how long it can take', async () => {
    await render(setup().view);
    expect(screen.getByText('On its way')).toBeOnTheScreen();
    expect(screen.getByTestId('sent-amount')).toHaveTextContent('0.2500 ETH');
    expect(screen.getByTestId('sent-to')).toHaveTextContent('$184.31 to Ana');
    expect(screen.getByTestId('sent-from')).toHaveTextContent('From Main');
    expect(screen.getByText('Usually confirmed in a few seconds')).toBeOnTheScreen();
    expect(haptic).toHaveBeenCalledWith('success');
  });

  it('has one primary action, no cancel once sent and no way to activity', async () => {
    const { view, handlers } = setup();
    await render(view);
    await fireEvent.press(screen.getByTestId('sent-done'));
    expect(handlers.onDone).toHaveBeenCalled();
    expect(screen.queryByText('Cancel')).toBeNull();
    expect(screen.queryByTestId('sent-activity')).toBeNull();
  });

  it('lists the network and the fee in a card, as the review did', async () => {
    await render(setup().view);
    expect(screen.getByText('Network')).toBeOnTheScreen();
    expect(screen.getByText('Sepolia')).toBeOnTheScreen();
    expect(screen.getByText('Fee')).toBeOnTheScreen();
    expect(screen.getByText('About $0.03')).toBeOnTheScreen();
    expect(screen.getByText('up to 0.0000252 ETH')).toBeOnTheScreen();
  });

  it('offers to copy the explorer link above Done and says Copied after the press', async () => {
    const onCopyLink = jest.fn();
    await render(setup({ onCopyLink }).view);
    await fireEvent.press(screen.getByTestId('sent-copy-link'));
    expect(onCopyLink).toHaveBeenCalled();
    expect(screen.getByText('Copied')).toBeOnTheScreen();
  });

  it('shows no link button when the network has no explorer', async () => {
    await render(setup().view);
    expect(screen.queryByTestId('sent-copy-link')).toBeNull();
  });

  it('turns the pending row into Confirmed with the block and the seconds it took', async () => {
    await render(
      setup({
        confirmation: {
          kind: 'confirmed',
          blockNumber: 24_881_302n,
          tookSeconds: 3,
          feeExact: '0.0000031 ETH',
        },
      }).view,
    );
    expect(screen.getByText('Confirmed')).toBeOnTheScreen();
    expect(screen.getByText('Block 24,881,302 \u00b7 took 3 seconds')).toBeOnTheScreen();
    expect(screen.queryByText('On its way')).toBeNull();
    expect(screen.queryByTestId('sent-pending')).toBeNull();
    expect(screen.getByTestId('sent-confirmed')).toBeOnTheScreen();
    expect(screen.getByText('0.0000031 ETH')).toBeOnTheScreen();
  });

  it('shows one fee once confirmed: what was paid, not the estimate beside it', async () => {
    await render(
      setup({
        confirmation: {
          kind: 'confirmed',
          blockNumber: 5n,
          tookSeconds: 2,
          feeExact: '0.0000031 ETH',
        },
      }).view,
    );
    expect(screen.getByText('0.0000031 ETH')).toBeOnTheScreen();
    expect(screen.queryByText('About $0.03')).toBeNull();
    expect(screen.queryByText('up to 0.0000252 ETH')).toBeNull();
  });

  it('puts the dollar value of the paid fee above the coin amount where there is a price', async () => {
    await render(
      setup({
        confirmation: {
          kind: 'confirmed',
          blockNumber: 5n,
          tookSeconds: 2,
          feeExact: '0.0000031 ETH',
          feeFiat: '$0.01',
        },
      }).view,
    );
    expect(screen.getByText('$0.01')).toBeOnTheScreen();
    expect(screen.getByText('0.0000031 ETH')).toBeOnTheScreen();
  });

  it('shows the ceiling once while pending on a network with no price', async () => {
    await render(
      setup({
        fiat: null,
        fee: {
          headline: '0.0000004 ETH',
          row: '0.0000004 ETH',
          exact: 'up to 0.0000004 ETH',
          rowDetail: 'Test money',
          both: 'up to 0.0000004 ETH',
        },
      }).view,
    );
    expect(screen.getByText('Up to 0.0000004 ETH')).toBeOnTheScreen();
    expect(screen.queryByText('0.0000004 ETH')).toBeNull();
  });

  it('says 1 second, not 1 seconds', async () => {
    await render(
      setup({
        confirmation: {
          kind: 'confirmed',
          blockNumber: 5n,
          tookSeconds: 1,
          feeExact: '0.0000031 ETH',
        },
      }).view,
    );
    expect(screen.getByText('Block 5 \u00b7 took 1 second')).toBeOnTheScreen();
  });

  it('a reverted transaction says it failed, names the fee it still cost and never says Confirmed', async () => {
    await render(
      setup({
        confirmation: {
          kind: 'reverted',
          blockNumber: 24_881_302n,
          tookSeconds: 3,
          feeExact: '0.0000031 ETH',
        },
      }).view,
    );
    expect(screen.getByTestId('sent-failed')).toBeOnTheScreen();
    expect(screen.getByText("It didn't go through")).toBeOnTheScreen();
    expect(screen.getByText('Failed')).toBeOnTheScreen();
    expect(screen.getByText('Block 24,881,302 \u00b7 took 3 seconds')).toBeOnTheScreen();
    expect(screen.getByText('0.0000031 ETH')).toBeOnTheScreen();
    expect(screen.queryByText('Confirmed')).toBeNull();
    expect(screen.queryByText('On its way')).toBeNull();
    expect(haptic).toHaveBeenCalledWith('error');
    expect(screen.getByTestId('sent-done')).toBeOnTheScreen();
  });

  it('says nothing left the wallet and offers Try again', async () => {
    const { view, handlers } = setup({ view: { kind: 'error', offline: false } });
    await render(view);
    expect(
      screen.getByText("Couldn't send. Nothing left your wallet. Try again."),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('send-retry'));
    expect(handlers.onRetry).toHaveBeenCalled();
  });

  it('adds the connection hint when offline', async () => {
    await render(setup({ view: { kind: 'error', offline: true } }).view);
    expect(screen.getByText('Connect to the internet and try again.')).toBeOnTheScreen();
  });

  it('leaves the dollar value out on a network with no price', async () => {
    await render(setup({ fiat: null }).view);
    expect(screen.getByTestId('sent-to')).toHaveTextContent(/^to Ana$/);
  });
});

describe('SuccessStep save as contact', () => {
  it('offers nothing when the recipient is already saved', async () => {
    await render(setup().view);
    expect(screen.queryByText('Save as contact')).toBeNull();
  });

  it('offers Save as contact above Done for a recipient that is not saved yet', async () => {
    const onSave = jest.fn();
    await render(setup({ contact: { savedAs: null, onSave } }).view);
    const button = screen.getByRole('button', { name: 'Save as contact' });
    expect(button).toBeEnabled();
    await fireEvent.press(button);
    expect(onSave).toHaveBeenCalledTimes(1);
    const labels = screen
      .getAllByRole('button')
      .map((entry) => String(entry.props['accessibilityLabel']));
    expect(labels.indexOf('Save as contact')).toBeLessThan(labels.indexOf('Done'));
  });

  it('says who it was saved as and cannot be pressed again', async () => {
    const onSave = jest.fn();
    await render(setup({ contact: { savedAs: 'Coinbase deposit 2', onSave } }).view);
    const button = screen.getByRole('button', { name: 'Saved as Coinbase deposit 2' });
    expect(button).toBeDisabled();
    await fireEvent.press(button);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('does not offer it for a send that failed or is still going', async () => {
    const contact = { savedAs: null, onSave: jest.fn() };
    await render(
      setup({
        contact,
        confirmation: {
          kind: 'reverted',
          blockNumber: 1n,
          tookSeconds: 3,
          feeExact: '0.0000031 ETH',
        },
      }).view,
    );
    expect(screen.queryByText('Save as contact')).toBeNull();
  });
});
