import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { AccessibilityInfo } from 'react-native';

import { copy } from '../copy/copy';
import type { GuardianReleaseFailure, GuardianReleaseStage } from './release';
import { GuardianReleaseView, type GuardianReleaseViewProps } from './ReleaseView';

function props(
  stage: GuardianReleaseStage,
  overrides: Partial<GuardianReleaseViewProps> = {},
): GuardianReleaseViewProps {
  return {
    state: { stage },
    offline: false,
    permission: 'granted',
    onRequestPermission: jest.fn(),
    onOpenSettings: jest.fn(),
    renderCamera: () => <Text>camera</Text>,
    readText: jest.fn().mockResolvedValue(''),
    onRequest: jest.fn(),
    onApprove: jest.fn(),
    onDecline: jest.fn(),
    onShareFrames: jest.fn(),
    onReset: jest.fn(),
    onClose: jest.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('withdrawal with the guardian, guardian phone', () => {
  it('scans the request and hands it on', async () => {
    let feed: (data: string) => void = () => undefined;
    const view = props(
      { kind: 'idle' },
      {
        renderCamera: (onCode) => {
          feed = onCode;
          return <Text>camera</Text>;
        },
      },
    );
    await render(<GuardianReleaseView {...view} />);
    expect(screen.getByText(copy.release.guardianScanTitle)).toBeOnTheScreen();
    feed('vgp1:1/1:AAAA');
    expect(view.onRequest).toHaveBeenCalledWith(['vgp1:1/1:AAAA']);
  });

  it('says it is checking, and signing, while those run', async () => {
    await render(<GuardianReleaseView {...props({ kind: 'checking' })} />);
    expect(screen.getByTestId('guardian-release-checking')).toBeOnTheScreen();
    await render(<GuardianReleaseView {...props({ kind: 'signing' })} />);
    expect(screen.getByTestId('guardian-release-signing')).toBeOnTheScreen();
  });

  it('offers approve and decline for a checked request, with the main phone named', async () => {
    const view = props({ kind: 'review', peerLabel: 'iPhone 15', hash: '0xabc' });
    await render(<GuardianReleaseView {...view} />);
    expect(screen.getByText(copy.release.reviewBody('iPhone 15'))).toBeOnTheScreen();
    expect(screen.getByTestId('guardian-release-hash')).toHaveTextContent('0xabc');
    await fireEvent.press(screen.getByTestId('guardian-release-approve'));
    expect(view.onApprove).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('guardian-release-decline'));
    expect(view.onDecline).toHaveBeenCalledTimes(1);
  });

  it('says plainly that approving replaces this phone, and with whom', async () => {
    const newGuardian = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
    const view = props({
      kind: 'review',
      peerLabel: 'iPhone 15',
      hash: '0xabc',
      replacement: { newGuardian },
    });
    await render(<GuardianReleaseView {...view} />);
    expect(screen.getByText(copy.release.replacementTitle)).toBeOnTheScreen();
    expect(screen.getByText(copy.release.replacementBody('iPhone 15'))).toBeOnTheScreen();
    expect(screen.getByTestId('guardian-release-new-guardian')).toHaveTextContent(newGuardian);
    expect(screen.queryByText(copy.release.reviewBody('iPhone 15'))).toBeNull();
    await fireEvent.press(screen.getByText(copy.release.replacementApprove));
    expect(view.onApprove).toHaveBeenCalledTimes(1);
  });

  it('shows the answer for the main phone to scan', async () => {
    const view = props({ kind: 'answered', parts: ['vgp1:1/1:SSSS'] });
    await render(<GuardianReleaseView {...view} />);
    expect(screen.getByText(copy.release.answeredTitle)).toBeOnTheScreen();
    expect(screen.getByTestId('frame-qr')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('guardian-release-done'));
    expect(view.onClose).toHaveBeenCalledTimes(1);
  });

  it('says a declined request signed nothing', async () => {
    const view = props({ kind: 'declined' });
    await render(<GuardianReleaseView {...view} />);
    expect(screen.getByText(copy.release.declinedBody)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('guardian-release-close'));
    expect(view.onClose).toHaveBeenCalledTimes(1);
  });

  it.each<GuardianReleaseFailure>([
    'offline',
    'expired',
    'tampered',
    'wrong-vault',
    'wrong-network',
    'stale',
    'mismatch',
    'unreadable',
    'failed',
  ])('says %s in words and offers another scan', async (reason) => {
    const view = props({ kind: 'failed', reason });
    await render(<GuardianReleaseView {...view} />);
    expect(screen.getByTestId('guardian-release-failed')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('guardian-release-again'));
    expect(view.onReset).toHaveBeenCalledTimes(1);
  });

  it.each<GuardianReleaseFailure>(['unavailable', 'locked', 'blocked'])(
    'ends on %s with only a way out',
    async (reason) => {
      const view = props({ kind: 'failed', reason });
      await render(<GuardianReleaseView {...view} />);
      expect(screen.queryByTestId('guardian-release-again')).toBeNull();
      await fireEvent.press(screen.getByTestId('guardian-release-close'));
      expect(view.onClose).toHaveBeenCalledTimes(1);
    },
  );

  it('says in words that the network is out of reach', async () => {
    await render(<GuardianReleaseView {...props({ kind: 'idle' }, { offline: true })} />);
    expect(screen.getByTestId('guardian-release-offline')).toBeOnTheScreen();
  });
});
