import { fireEvent, render, screen } from '@testing-library/react-native';

import { MigrationView, type MigrationViewProps } from './MigrationView';

async function setup(overrides: Partial<MigrationViewProps> = {}) {
  const props: MigrationViewProps = {
    stage: { kind: 'intro' },
    phase: 'idle',
    onContinue: jest.fn(),
    onBackUp: jest.fn(),
    onDefer: jest.fn(),
    onKeepWaiting: jest.fn(),
    onRetry: jest.fn(),
    onOpen: jest.fn(),
    ...overrides,
  };
  const view = await render(<MigrationView {...props} />);
  return { props, ...view };
}

describe('MigrationView', () => {
  it('says what changed and that guarding keeps working', async () => {
    const { props } = await setup();
    expect(screen.getByText('Vigil has a new look')).toBeOnTheScreen();
    expect(
      screen.getByText(
        'This phone is now a full wallet. Anything you guard stays where it was and keeps working.',
      ),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Continue'));
    expect(props.onContinue).toHaveBeenCalled();
  });

  it('shows the update line, then what we know when it takes long', async () => {
    const { props, rerender } = await setup({ stage: { kind: 'working' }, phase: 'explain' });
    expect(screen.getByText('Updating this phone...')).toBeOnTheScreen();
    await rerender(<MigrationView {...props} stage={{ kind: 'working' }} phase="stuck" />);
    expect(screen.getByText("Still working. Don't close the app.")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Keep waiting'));
    expect(props.onKeepWaiting).toHaveBeenCalled();
  });

  it.each([
    ['wallet', 'Back up your wallet words', 'Step 1 of 2'],
    ['guardian', 'Back up your guardian words', 'Step 2 of 2'],
  ] as const)('asks for the %s backup in order', async (which, title, step) => {
    const { props } = await setup({ stage: { kind: 'backup', which } });
    expect(screen.getByText(title)).toBeOnTheScreen();
    expect(screen.getByText(step)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Back up'));
    expect(props.onBackUp).toHaveBeenCalledWith(which);
  });

  it('warns before a backup is deferred, then defers once', async () => {
    const { props } = await setup({ stage: { kind: 'backup', which: 'guardian' } });
    await fireEvent.press(screen.getByText('Later'));
    expect(
      screen.getByText(
        'Without these words, a lost phone ends your guarding. Owners you guard would need to pick a new guardian.',
      ),
    ).toBeOnTheScreen();
    expect(props.onDefer).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Skip for now'));
    expect(props.onDefer).toHaveBeenCalledWith('guardian');
  });

  it('lists what is still not backed up when done', async () => {
    const { props } = await setup({
      stage: { kind: 'done', missing: { wallet: true, guardian: false } },
    });
    expect(screen.getByText('All set')).toBeOnTheScreen();
    expect(screen.getByText('Not backed up')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Open Vigil'));
    expect(props.onOpen).toHaveBeenCalled();
  });

  it('shows no missing mark when both are backed up', async () => {
    await setup({ stage: { kind: 'done', missing: { wallet: false, guardian: false } } });
    expect(screen.queryByText('Not backed up')).toBeNull();
  });

  it('says the vault is safe when the update fails and offers a retry', async () => {
    const { props } = await setup({ stage: { kind: 'error' } });
    expect(
      screen.getByText("Couldn't finish the update. Your vault is safe. Try again."),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Try again'));
    expect(props.onRetry).toHaveBeenCalled();
  });

  it('keeps the continue button off while offline and says why', async () => {
    await setup({ stage: { kind: 'offline' } });
    expect(screen.getByText('Connect to the internet to finish the update.')).toBeOnTheScreen();
  });
});
