import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { haptic } from '../../components/haptics';
import { SuccessStep, sendingLateAfterMs, type SuccessStepProps } from './SuccessStep';

jest.mock('../../components/haptics', () => ({ haptic: jest.fn() }));
jest.mock('../../components/useReducedMotion', () => ({
  useReducedMotion: () => false,
  useScreenReaderEnabled: () => false,
}));

function setup(props: Partial<SuccessStepProps> = {}) {
  const handlers = { onDone: jest.fn(), onActivity: jest.fn(), onRetry: jest.fn() };
  return {
    handlers,
    view: (
      <SuccessStep
        view={{ kind: 'sent' }}
        amount="0.2500 ETH"
        to={'0x71C7…976F (Ana)'}
        networkName="Sepolia"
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
  it('says Sent with the amount, the recipient and that it is waiting to confirm', async () => {
    await render(setup().view);
    expect(screen.getByText('Sent')).toBeOnTheScreen();
    expect(screen.getByTestId('sent-amount')).toHaveTextContent('0.2500 ETH');
    expect(screen.getByTestId('sent-to')).toHaveTextContent('to 0x71C7…976F (Ana)');
    expect(screen.getByText('Waiting for the network to confirm')).toBeOnTheScreen();
    expect(screen.getByText('It can take about 15 seconds to confirm.')).toBeOnTheScreen();
    expect(haptic).toHaveBeenCalledWith('success');
  });

  it('has one primary action and a quiet way to activity, and no cancel once sent', async () => {
    const { view, handlers } = setup();
    await render(view);
    await fireEvent.press(screen.getByTestId('sent-done'));
    await fireEvent.press(screen.getByTestId('sent-activity'));
    expect(handlers.onDone).toHaveBeenCalled();
    expect(handlers.onActivity).toHaveBeenCalled();
    expect(screen.queryByText('Cancel')).toBeNull();
  });

  it('keeps the explorer link under Details', async () => {
    const onExplorer = jest.fn();
    await render(setup({ onExplorer }).view);
    expect(screen.queryByTestId('sent-explorer')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Details' }));
    await fireEvent.press(screen.getByTestId('sent-explorer'));
    expect(onExplorer).toHaveBeenCalled();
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
});
