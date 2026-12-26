import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { Text } from 'react-native';

import { RestoreView, type RestoreViewProps } from './RestoreView';

async function setup(overrides: Partial<RestoreViewProps> = {}) {
  const props: RestoreViewProps = {
    stage: { kind: 'scan' },
    permission: 'granted',
    onRequestPermission: jest.fn(),
    renderCamera: () => <Text>camera</Text>,
    onParts: jest.fn(),
    readText: () => Promise.resolve(''),
    maxGuarded: 8,
    phase: 'idle',
    onWords: jest.fn(),
    onRetry: jest.fn(),
    onScanAgain: jest.fn(),
    onJoinNew: jest.fn(),
    onKeepWaiting: jest.fn(),
    onCancel: jest.fn(),
    onClose: jest.fn(),
    ...overrides,
  };
  const view = await render(<RestoreView {...props} />);
  return { props, ...view };
}

describe('RestoreView', () => {
  // A pasted handover code runs to several lines; the page scrolls so Use text stays reachable.
  it('scrolls the scan page and keeps taps while the keyboard is up', async () => {
    await setup();
    const page = screen.getByTestId('restore-scan-page');
    expect(page.props['keyboardShouldPersistTaps']).toBe('handled');
    expect(within(page).getByTestId('restore-scan-paste-submit')).toBeOnTheScreen();
  });

  it('asks for the guardian words before any scan', async () => {
    const { props } = await setup({ stage: { kind: 'words' } });
    expect(screen.getByText('Enter your guardian words first')).toBeOnTheScreen();
    expect(screen.queryByText('camera')).toBeNull();
    await fireEvent.press(screen.getByText('Enter guardian words'));
    expect(props.onWords).toHaveBeenCalled();
  });

  it.each([
    ['guarding-active', 'including the vaults it guards and any imported keys'],
    ['failed', "Couldn't restore the guardian words. Try again."],
  ] as const)('explains a words result of %s', async (problem, words) => {
    await setup({ stage: { kind: 'words', problem } });
    expect(screen.getByText(new RegExp(words))).toBeOnTheScreen();
  });

  it('scans the vault code', async () => {
    await setup();
    expect(screen.getByText('camera')).toBeOnTheScreen();
    expect(screen.getByText("Scan the owner's vault code")).toBeOnTheScreen();
  });

  it('explains a denied camera instead of showing one', async () => {
    await setup({ permission: 'denied' });
    expect(screen.queryByText('camera')).toBeNull();
  });

  it('lists the three checks while checking, with words on the slow ladder', async () => {
    const { props, rerender } = await setup({
      stage: { kind: 'checking', found: 'pass', key: 'loading', listed: 'loading' },
      phase: 'explain',
    });
    expect(screen.getByText('Vault found')).toBeOnTheScreen();
    expect(screen.getByText('Your guardian key')).toBeOnTheScreen();
    expect(screen.getByText('Vault lists this key')).toBeOnTheScreen();
    expect(screen.getByText('Checking with the network...')).toBeOnTheScreen();
    await rerender(
      <RestoreView
        {...props}
        stage={{ kind: 'checking', found: 'pass', key: 'loading', listed: 'loading' }}
        phase="stuck"
      />,
    );
    await fireEvent.press(screen.getByText('Cancel'));
    expect(props.onCancel).toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Keep waiting'));
    expect(props.onKeepWaiting).toHaveBeenCalled();
  });

  it('says the guard is back', async () => {
    const { props } = await setup({ stage: { kind: 'done', ownerName: 'Ana' } });
    expect(screen.getByText("You're guarding Ana's vault again")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Done'));
    expect(props.onClose).toHaveBeenCalled();
  });

  it('says the key is not listed and offers the way forward', async () => {
    const { props } = await setup({ stage: { kind: 'declined', ownerName: 'Ana' } });
    expect(screen.getByText("Ana's vault doesn't list your key")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Join as a new guardian'));
    expect(props.onJoinNew).toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Scan another code'));
    expect(props.onScanAgain).toHaveBeenCalled();
  });

  it('names the limit from the core and never types it', async () => {
    await setup({ stage: { kind: 'full' }, maxGuarded: 5 });
    expect(
      screen.getByText('This phone is guarding 5 vaults, the most it can guard'),
    ).toBeOnTheScreen();
  });

  it('keeps a retry when offline', async () => {
    const { props } = await setup({ stage: { kind: 'offline' } });
    expect(screen.getByText("You're offline")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Try again'));
    expect(props.onRetry).toHaveBeenCalled();
  });

  it('says a wrong code is not a vault code', async () => {
    await setup({ stage: { kind: 'invalid' } });
    expect(screen.getByText("That isn't a Vigil vault code.")).toBeOnTheScreen();
  });
});
