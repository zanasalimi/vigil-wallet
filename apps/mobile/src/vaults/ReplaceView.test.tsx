import { fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Text } from 'react-native';

import { copy } from '../copy/copy';
import type { ReplaceFailure, ReplaceStage, ReplaceState } from './replace';
import { ReplaceView, type ReplaceViewProps } from './ReplaceView';

function props(
  stage: ReplaceStage,
  overrides: Partial<ReplaceViewProps> = {},
  notice: ReplaceState['notice'] = null,
): ReplaceViewProps {
  return {
    state: { stage, notice },
    oldLabel: 'Pixel 8',
    newLabel: 'Pixel 9',
    remainingMs: 200_000,
    offline: false,
    permission: 'granted',
    onRequestPermission: jest.fn(),
    onOpenSettings: jest.fn(),
    renderCamera: () => <Text>camera</Text>,
    readText: jest.fn().mockResolvedValue(''),
    onStart: jest.fn(),
    onPairAgain: jest.fn(),
    onAnswer: jest.fn(),
    onShareFrames: jest.fn(),
    onCancel: jest.fn(),
    onDismiss: jest.fn(),
    onClose: jest.fn(),
    ...overrides,
  };
}

const waiting: ReplaceStage = {
  kind: 'waiting',
  parts: ['vgp1:1/2:AAAA', 'vgp1:2/2:BBBB'],
  expiresAtMs: 1,
  guardianLabel: 'Pixel 8',
  newLabel: 'Pixel 9',
};

beforeEach(() => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('replacing the guardian, main phone', () => {
  it('names both phones and asks the current guardian when ready', async () => {
    const view = props({ kind: 'idle' });
    await render(<ReplaceView {...view} />);
    expect(
      screen.getByText(copy.replaceGuardian.readyBody('Pixel 8', 'Pixel 9')),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('replace-start'));
    expect(view.onStart).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['signing', 'replace-signing'],
    ['submitting', 'replace-submitting'],
  ] as const)('says it is %s while that runs', async (kind, testID) => {
    await render(<ReplaceView {...props({ kind })} />);
    expect(screen.getByTestId(testID)).toBeOnTheScreen();
  });

  it('says it waits for the network after sending', async () => {
    await render(<ReplaceView {...props({ kind: 'confirming', hash: '0x01' })} />);
    expect(screen.getByTestId('replace-confirming')).toBeOnTheScreen();
  });

  it('shows the request, the time left and the scan for the answer while waiting', async () => {
    const view = props(waiting);
    await render(<ReplaceView {...view} />);
    expect(screen.getByText(copy.replaceGuardian.waitingTitle('Pixel 8'))).toBeOnTheScreen();
    expect(screen.getByTestId('frame-qr')).toBeOnTheScreen();
    expect(screen.getByTestId('replace-time-left')).toBeOnTheScreen();
    expect(screen.getByText(copy.replaceGuardian.cancelNote)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('replace-cancel'));
    expect(view.onCancel).toHaveBeenCalledTimes(1);
  });

  it.each(['tampered', 'unreadable'] as const)(
    'keeps waiting and says why when a scan is %s',
    async (notice) => {
      await render(<ReplaceView {...props(waiting, {}, notice)} />);
      expect(screen.getByTestId('replace-notice')).toBeOnTheScreen();
      expect(screen.getByTestId('replace-scan')).toBeOnTheScreen();
    },
  );

  it('says the new guardian is in place, and shows what it scans to take the vault on', async () => {
    const view = props({ kind: 'done', guardianLabel: 'Pixel 9', handover: ['vgp1:1/1:HHHH'] });
    await render(<ReplaceView {...view} />);
    expect(screen.getByText(copy.replaceGuardian.doneBody('Pixel 9'))).toBeOnTheScreen();
    expect(screen.getByTestId('frame-qr')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('replace-done'));
    expect(view.onClose).toHaveBeenCalledTimes(1);
  });

  it('says so when the vault code for the new guardian could not be made', async () => {
    await render(
      <ReplaceView {...props({ kind: 'done', guardianLabel: 'Pixel 9', handover: null })} />,
    );
    expect(screen.getByText(copy.replaceGuardian.handoverUnavailable)).toBeOnTheScreen();
    expect(screen.queryByTestId('frame-qr')).toBeNull();
  });

  it('points to the recovery words or the exit when the current guardian did not answer', async () => {
    await render(<ReplaceView {...props({ kind: 'failed', reason: 'expired' })} />);
    expect(screen.getByText(copy.replaceGuardian.expiredTitle)).toBeOnTheScreen();
    expect(screen.getByText(copy.replaceGuardian.failure.expired)).toBeOnTheScreen();
  });

  it.each([
    ['offline', copy.replaceGuardian.failure.offline],
    ['mismatch', copy.replaceGuardian.failure.mismatch],
    ['stale', copy.replaceGuardian.failure.stale],
    ['tampered', copy.replaceGuardian.failure.tampered],
    ['unreadable', copy.replaceGuardian.failure.unreadable],
    ['would-fail', copy.replaceGuardian.failure.wouldFail],
    ['short-of-fee', copy.replaceGuardian.failure.shortOfFee],
    ['reverted', copy.replaceGuardian.failure.reverted],
    ['different', copy.replaceGuardian.failure.different],
    ['refused', copy.replaceGuardian.failure.refused],
    ['unconfirmed', copy.replaceGuardian.failure.unconfirmed],
    ['failed', copy.replaceGuardian.failure.failed],
  ] as const satisfies readonly (readonly [ReplaceFailure, string])[])(
    'says what happened when it ends %s, and offers to try again',
    async (reason, message) => {
      const view = props({ kind: 'failed', reason });
      await render(<ReplaceView {...view} />);
      expect(screen.getByText(message)).toBeOnTheScreen();
      await fireEvent.press(screen.getByTestId('replace-again'));
      expect(view.onDismiss).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ['unavailable', copy.replaceGuardian.failure.unavailable],
    ['locked', copy.replaceGuardian.failure.locked],
    ['cancelled', copy.replaceGuardian.failure.cancelled],
    ['blocked', copy.replaceGuardian.failure.blocked],
  ] as const satisfies readonly (readonly [ReplaceFailure, string])[])(
    'closes instead of retrying when it ends %s',
    async (reason, message) => {
      const view = props({ kind: 'failed', reason });
      await render(<ReplaceView {...view} />);
      expect(screen.getByText(message)).toBeOnTheScreen();
      await fireEvent.press(screen.getByTestId('replace-close'));
      expect(view.onClose).toHaveBeenCalledTimes(1);
    },
  );

  it('lists the core reasons when the sheet blocked it', async () => {
    await render(
      <ReplaceView {...props({ kind: 'failed', reason: 'blocked', reasons: ['one', 'two'] })} />,
    );
    expect(screen.getByTestId('replace-reasons')).toHaveTextContent('one two');
  });

  it('says the network cannot be reached before it starts', async () => {
    await render(<ReplaceView {...props({ kind: 'idle' }, { offline: true })} />);
    expect(screen.getByTestId('replace-offline')).toBeOnTheScreen();
  });

  it('does not say it once the replacement is done', async () => {
    await render(
      <ReplaceView
        {...props({ kind: 'done', guardianLabel: 'Pixel 9', handover: null }, { offline: true })}
      />,
    );
    expect(screen.queryByTestId('replace-offline')).toBeNull();
  });
});
