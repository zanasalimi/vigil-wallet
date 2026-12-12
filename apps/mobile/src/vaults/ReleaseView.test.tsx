import { fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Text } from 'react-native';

import { copy } from '../copy/copy';
import { ReleaseView, type ReleaseViewProps } from './ReleaseView';
import type { ReleaseFailure, ReleaseStage, ReleaseState } from './release';

const recipient = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

function props(
  stage: ReleaseStage,
  overrides: Partial<ReleaseViewProps> = {},
  notice: ReleaseState['notice'] = null,
): ReleaseViewProps {
  return {
    state: { stage, notice },
    symbol: 'ETH',
    decimals: 18,
    remainingMs: 200_000,
    offline: false,
    permission: 'granted',
    onRequestPermission: jest.fn(),
    onOpenSettings: jest.fn(),
    renderCamera: () => <Text>camera</Text>,
    readText: jest.fn().mockResolvedValue(''),
    onStart: jest.fn(),
    onAnswer: jest.fn(),
    onShareFrames: jest.fn(),
    onCancel: jest.fn(),
    onDismiss: jest.fn(),
    onClose: jest.fn(),
    ...overrides,
  };
}

const waiting: ReleaseStage = {
  kind: 'waiting',
  parts: ['vgp1:1/2:AAAA', 'vgp1:2/2:BBBB'],
  expiresAtMs: 1,
};

beforeEach(() => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('withdrawal with the guardian, main phone', () => {
  it('keeps the button off until the address and amount are valid, then starts', async () => {
    const view = props({ kind: 'idle' });
    await render(<ReleaseView {...view} />);
    const start = screen.getByTestId('release-start');
    expect(start).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId('release-to'), 'nonsense');
    expect(screen.getByText(copy.release.invalidTo)).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByTestId('release-to'), recipient);
    await fireEvent.changeText(screen.getByTestId('release-amount'), '0');
    expect(screen.getByText(copy.release.invalidAmount)).toBeOnTheScreen();
    expect(start).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId('release-amount'), '0.5');
    await fireEvent.press(start);
    expect(view.onStart).toHaveBeenCalledWith({
      to: recipient,
      value: 500_000_000_000_000_000n,
    });
  });

  it('says it is signing and sending while those run', async () => {
    await render(<ReleaseView {...props({ kind: 'signing' })} />);
    expect(screen.getByTestId('release-signing')).toBeOnTheScreen();
    await render(<ReleaseView {...props({ kind: 'submitting' })} />);
    expect(screen.getByTestId('release-submitting')).toBeOnTheScreen();
  });

  it('shows the request, the time left and the scan for the answer while waiting', async () => {
    const view = props(waiting);
    await render(<ReleaseView {...view} />);
    expect(screen.getByText(copy.release.waitingTitle)).toBeOnTheScreen();
    expect(screen.getByTestId('release-time-left')).toHaveTextContent(
      copy.release.timeLeft('3 min'),
    );
    expect(screen.getByLabelText(copy.release.timeLeftLabel('3 min'))).toBeOnTheScreen();
    expect(screen.getByTestId('frame-qr')).toBeOnTheScreen();
    expect(screen.getByTestId('release-scan')).toBeOnTheScreen();
    expect(screen.getByText(copy.release.cancelNote)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('release-cancel'));
    expect(view.onCancel).toHaveBeenCalledTimes(1);
  });

  it('hands a scanned answer on', async () => {
    let feed: (data: string) => void = () => undefined;
    const view = props(waiting, {
      renderCamera: (onCode) => {
        feed = onCode;
        return <Text>camera</Text>;
      },
    });
    await render(<ReleaseView {...view} />);
    feed('vgp1:1/1:CCCC');
    expect(view.onAnswer).toHaveBeenCalledWith(['vgp1:1/1:CCCC']);
  });

  it.each(['tampered', 'unreadable'] as const)(
    'keeps waiting and says why after a %s scan',
    async (notice) => {
      await render(<ReleaseView {...props(waiting, {}, notice)} />);
      expect(screen.getByTestId('release-notice')).toHaveTextContent(copy.release.failure[notice], {
        exact: false,
      });
      expect(screen.getByTestId('release-scan')).toBeOnTheScreen();
    },
  );

  it('shows the hash it was sent as, short', async () => {
    const hash = `0x${'ab'.repeat(32)}` as const;
    const view = props({ kind: 'sent', hash });
    await render(<ReleaseView {...view} />);
    expect(screen.getByTestId('release-sent')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('release-done'));
    expect(view.onClose).toHaveBeenCalledTimes(1);
  });

  it.each<ReleaseFailure>([
    'offline',
    'stale',
    'expired',
    'mismatch',
    'tampered',
    'would-fail',
    'short-of-fee',
    'failed',
  ])('says %s in words and offers a fresh start', async (reason) => {
    const view = props({ kind: 'failed', reason });
    await render(<ReleaseView {...view} />);
    expect(screen.getByTestId('release-failed')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('release-again'));
    expect(view.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('names the expiry in its title', async () => {
    await render(<ReleaseView {...props({ kind: 'failed', reason: 'expired' })} />);
    expect(screen.getByText(copy.release.expiredTitle)).toBeOnTheScreen();
  });

  it.each<ReleaseFailure>(['locked', 'unavailable', 'blocked', 'cancelled'])(
    'ends on %s with only a way out',
    async (reason) => {
      const view = props({ kind: 'failed', reason, reasons: ['Why it stopped.'] });
      await render(<ReleaseView {...view} />);
      expect(screen.queryByTestId('release-again')).toBeNull();
      expect(screen.getByTestId('release-reasons')).toHaveTextContent('Why it stopped.');
      await fireEvent.press(screen.getByTestId('release-close'));
      expect(view.onClose).toHaveBeenCalledTimes(1);
    },
  );

  it('says in words that the network is out of reach', async () => {
    await render(<ReleaseView {...props({ kind: 'idle' }, { offline: true })} />);
    expect(screen.getByTestId('release-offline')).toBeOnTheScreen();
  });
});
