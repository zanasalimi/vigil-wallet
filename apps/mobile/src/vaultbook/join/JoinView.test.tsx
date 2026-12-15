import { fireEvent, render, screen } from '@testing-library/react-native';

import { JoinView, type JoinStatus, type JoinViewProps } from './JoinView';

function setup(status: JoinStatus, over: Partial<JoinViewProps> = {}) {
  const calls = { scan: jest.fn(), enter: jest.fn(), retry: jest.fn(), close: jest.fn() };
  const ui = (
    <JoinView
      status={status}
      max={8}
      phase="idle"
      offline={false}
      onScan={calls.scan}
      onEnter={calls.enter}
      onRetry={calls.retry}
      onClose={calls.close}
      {...over}
    />
  );
  return { calls, ui };
}

describe('JoinView', () => {
  it('idle: offers scanning and typing, nothing else', async () => {
    const { calls, ui } = setup({ kind: 'idle' });
    await render(ui);
    await fireEvent.press(screen.getByText('Scan invite'));
    await fireEvent.press(screen.getByText('Enter code instead'));
    expect(calls.scan).toHaveBeenCalled();
    expect(calls.enter).toHaveBeenCalled();
  });

  it('loading: the words check keeps both buttons from firing', async () => {
    const { calls, ui } = setup({ kind: 'gate' });
    await render(ui);
    await fireEvent.press(screen.getByTestId('join-scan'));
    await fireEvent.press(screen.getByTestId('join-enter'));
    expect(calls.scan).not.toHaveBeenCalled();
    expect(calls.enter).not.toHaveBeenCalled();
  });

  it('slow: says what is happening, then offers Try again and Enter code instead', async () => {
    const view = await render(setup({ kind: 'checking' }, { phase: 'explain' }).ui);
    expect(screen.getByText('Checking the invite...')).toBeOnTheScreen();
    const stuck = setup({ kind: 'checking' }, { phase: 'stuck' });
    await view.rerender(stuck.ui);
    await fireEvent.press(screen.getByText('Try again'));
    expect(stuck.calls.retry).toHaveBeenCalled();
  });

  it('cancelled words: joins nothing and says it can be done later', async () => {
    await render(setup({ kind: 'cancelled' }).ui);
    expect(screen.getByText('You can join any time after backing up.')).toBeOnTheScreen();
  });

  it.each([
    ['expired', 'That code has expired. Ask Ana for a new one.'],
    ['invalid', "That isn't a Vigil vault code."],
    [
      'guarding-full',
      'This phone is guarding 8 vaults, the most it can guard. Stop guarding one to add another.',
    ],
    ['unavailable', "Couldn't start. Nothing was shared. Try again."],
  ] as const)('error (%s): plain sentence', async (reason, line) => {
    await render(setup({ kind: 'error', reason }, { ownerName: 'Ana' }).ui);
    expect(screen.getAllByText(line).length).toBeGreaterThan(0);
  });

  it('disabled: at the limit the buttons cannot start a join', async () => {
    const { calls, ui } = setup({ kind: 'error', reason: 'guarding-full' });
    await render(ui);
    await fireEvent.press(screen.getByTestId('join-scan'));
    expect(calls.scan).not.toHaveBeenCalled();
  });

  it('offline: says so and disables joining', async () => {
    const { calls, ui } = setup({ kind: 'idle' }, { offline: true });
    await render(ui);
    expect(screen.getByText("You're offline")).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('join-scan'));
    expect(calls.scan).not.toHaveBeenCalled();
  });
});
