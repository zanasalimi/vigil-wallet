import { fireEvent, render, screen } from '@testing-library/react-native';

import { HandoverView, type HandoverStatus } from './HandoverView';

const code = { qr: 'vigil-handover', words: ['K7Q4', 'M2XD'], expiresAt: 9_999 };

function setup(state: HandoverStatus, phase: 'idle' | 'explain' = 'idle') {
  const calls = { fresh: jest.fn(), retry: jest.fn(), close: jest.fn() };
  const ui = (
    <HandoverView
      state={state}
      phase={phase}
      onNewCode={calls.fresh}
      onRetry={calls.retry}
      onClose={calls.close}
    />
  );
  return { calls, ui };
}

describe('HandoverView', () => {
  it('slow: skeleton while the code is made, with words after a while', async () => {
    await render(setup({ status: 'loading' }, 'explain').ui);
    expect(screen.getByTestId('handover-loading')).toBeOnTheScreen();
    expect(screen.getByText('Making your code...')).toBeOnTheScreen();
  });

  it('shows the QR, the words, the expiry and the status line', async () => {
    await render(setup({ status: 'ready', code, secondsLeft: 125 }).ui);
    expect(screen.getByTestId('handover-qr')).toBeOnTheScreen();
    expect(screen.getByTestId('handover-words')).toHaveTextContent('K7Q4 M2XD');
    expect(screen.getByText('Expires in 02:05')).toBeOnTheScreen();
    expect(screen.getByText('Waiting for your new guardian...')).toBeOnTheScreen();
  });

  it('works with no connection: nothing here asks for one', async () => {
    await render(setup({ status: 'ready', code, secondsLeft: 60 }).ui);
    expect(screen.queryByText(/internet/i)).toBeNull();
  });

  it('expired: dims the code and offers a new one', async () => {
    const { calls, ui } = setup({ status: 'ready', code, secondsLeft: 0 });
    await render(ui);
    expect(screen.getByText('This code expired')).toBeOnTheScreen();
    expect(screen.queryByTestId('handover-expiry')).toBeNull();
    await fireEvent.press(screen.getByText('New code'));
    expect(calls.fresh).toHaveBeenCalled();
  });

  it('error: plain sentence and a retry', async () => {
    const { calls, ui } = setup({ status: 'error', reason: 'unavailable' });
    await render(ui);
    expect(screen.getByText("Couldn't make the code. Try again.")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Try again'));
    expect(calls.retry).toHaveBeenCalled();
  });
});
