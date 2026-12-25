import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Text } from 'react-native';

import { copy } from '../../copy/copy';
import { ReleaseView, type ReleaseViewProps } from './ReleaseView';

const request = {
  kind: 'payment' as const,
  ownerName: 'Ana',
  vaultName: "Ana's vault",
  value: 2n * 10n ** 18n,
  to: '0x8F3a000000000000000000000000000000004e2B',
  expiresAt: 1_000,
};

async function setup(overrides: Partial<ReleaseViewProps> = {}) {
  const props: ReleaseViewProps = {
    stage: { kind: 'scan' },
    permission: 'granted',
    onRequestPermission: jest.fn(),
    renderCamera: () => <Text>camera</Text>,
    onParts: jest.fn(),
    readText: () => Promise.resolve(''),
    symbol: 'ETH',
    decimals: 18,
    secondsLeft: 600,
    phase: 'idle',
    onRelease: jest.fn(),
    onDecline: jest.fn(),
    onKeepWaiting: jest.fn(),
    onRetry: jest.fn(),
    onShare: jest.fn(),
    onClose: jest.fn(),
    ...overrides,
  };
  const view = await render(<ReleaseView {...props} />);
  return { props, ...view };
}

const replacement = {
  kind: 'replacement' as const,
  ownerName: 'Ana',
  vaultName: "Ana's vault",
  expiresAt: 1_000,
};

describe('ReleaseView', () => {
  it('scans the owner request', async () => {
    await setup();
    expect(screen.getByText('camera')).toBeOnTheScreen();
    expect(screen.getByText('Scan the request on their phone')).toBeOnTheScreen();
  });

  // A pasted request runs to several lines; the page scrolls so Use text stays reachable.
  it('scrolls the scan page and keeps taps while the keyboard is up', async () => {
    await setup();
    const page = screen.getByTestId('release-scan-page');
    expect(page.props['keyboardShouldPersistTaps']).toBe('handled');
    expect(within(page).getByTestId('release-scan-paste-submit')).toBeOnTheScreen();
  });

  it.each(['undetermined', 'denied'] as const)('explains a %s camera', async (permission) => {
    const { props } = await setup({ permission });
    expect(screen.queryByText('camera')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: /camera|settings/i }));
    expect(props.onRequestPermission).toHaveBeenCalled();
  });

  it('checks the request with words on the slow ladder', async () => {
    await setup({ stage: { kind: 'verifying' }, phase: 'explain' });
    expect(screen.getByText('Checking the request...')).toBeOnTheScreen();
  });

  it('shows who asks, how much and where, with the countdown', async () => {
    await setup({ stage: { kind: 'review', request }, secondsLeft: 125 });
    expect(screen.getByText('Release this withdrawal')).toBeOnTheScreen();
    expect(
      screen.getByText(
        "Ana asked to withdraw sooner. Only release it if you are with them and sure it's them.",
      ),
    ).toBeOnTheScreen();
    expect(screen.getByText('2 ETH')).toBeOnTheScreen();
    expect(screen.getByText('0x8F3a…4e2B')).toBeOnTheScreen();
    expect(screen.getByText('2 min left to answer')).toBeOnTheScreen();
  });

  it('declines without releasing', async () => {
    const { props } = await setup({ stage: { kind: 'review', request } });
    await fireEvent.press(screen.getByText("Don't release"));
    expect(props.onDecline).toHaveBeenCalled();
    expect(props.onRelease).not.toHaveBeenCalled();
  });

  it('turns the hold off once the request expired', async () => {
    await setup({ stage: { kind: 'review', request }, secondsLeft: 0 });
    expect(screen.getByText('This request expired. Ask for a new one.')).toBeOnTheScreen();
    expect(screen.getByTestId('release-hold')).toBeDisabled();
  });

  it('says what it is doing while releasing and offers the next step when stuck', async () => {
    const { props, rerender } = await setup({ stage: { kind: 'releasing' }, phase: 'explain' });
    expect(screen.getByText('Releasing...')).toBeOnTheScreen();
    await rerender(<ReleaseView {...props} stage={{ kind: 'releasing' }} phase="stuck" />);
    await fireEvent.press(screen.getByText('Keep waiting'));
    expect(props.onKeepWaiting).toHaveBeenCalled();
  });

  it('cycles the answer parts for the owner phone to scan', async () => {
    jest.useFakeTimers();
    await setup({ stage: { kind: 'answer', frames: ['a', 'b', 'c'] } });
    expect(screen.getByText(copy.pairing.part(1, 3))).toBeOnTheScreen();
    await act(() => {
      jest.advanceTimersByTime(1_200);
    });
    expect(screen.getByText(copy.pairing.part(2, 3))).toBeOnTheScreen();
    jest.useRealTimers();
  });

  it.each([
    ['invalid', "That isn't a Vigil withdrawal request."],
    ['expired', 'This request expired. Ask for a new one.'],
    ['offline', 'Connect to the internet to release a withdrawal.'],
    ['rejected', "Couldn't release it. Nothing moved. Try again."],
  ] as const)('says %s in plain words with a retry', async (reason, words) => {
    const { props } = await setup({ stage: { kind: 'error', reason } });
    expect(screen.getByText(words)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Try again'));
    expect(props.onRetry).toHaveBeenCalled();
  });

  describe('a request to replace this guardian', () => {
    it('asks whether to approve a new guardian, with no amount, and the countdown', async () => {
      await setup({ stage: { kind: 'review', request: replacement }, secondsLeft: 125 });
      expect(screen.getByText('Approve a new guardian?')).toBeOnTheScreen();
      expect(
        screen.getByText(
          'Ana wants to replace you as guardian of this vault. Approve only if they asked you.',
        ),
      ).toBeOnTheScreen();
      expect(screen.queryByTestId('release-amount')).toBeNull();
      expect(screen.getByText('2 min left to answer')).toBeOnTheScreen();
      expect(screen.getByText('Hold to approve')).toBeOnTheScreen();
    });

    it('approves with the hold and declines with its own words', async () => {
      const { props } = await setup({ stage: { kind: 'review', request: replacement } });
      await fireEvent.press(screen.getByText("Don't approve"));
      expect(props.onDecline).toHaveBeenCalled();
      expect(props.onRelease).not.toHaveBeenCalled();
    });

    it('turns the hold off once the request expired', async () => {
      await setup({ stage: { kind: 'review', request: replacement }, secondsLeft: 0 });
      expect(screen.getByTestId('release-hold')).toBeDisabled();
    });

    it.each([
      [
        'stale',
        'The vault changed since this request was made. Nothing was signed. Ask for a new one.',
      ],
      ['mismatch', "This isn't the change the two phones agreed on. Nothing was signed."],
    ] as const)('says %s in plain words', async (reason, words) => {
      await setup({ stage: { kind: 'error', reason } });
      expect(screen.getByText(words)).toBeOnTheScreen();
    });

    it.each([
      ['offline', 'Connect to the internet to approve a new guardian.'],
      ['rejected', "Couldn't approve it. Nothing changed. Try again."],
    ] as const)('says %s without speaking of a withdrawal', async (reason, words) => {
      await setup({ stage: { kind: 'error', reason, replacement: true } });
      expect(screen.getByText('Approve a new guardian?')).toBeOnTheScreen();
      expect(screen.getByText(words)).toBeOnTheScreen();
      expect(screen.queryByText(/withdraw|release/i)).toBeNull();
    });
  });
});
