import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { copy } from '../copy/copy';
import type { PairingState } from './controller';
import { PairingView, type PairingViewProps } from './PairingView';

jest.mock('../components/useReducedMotion', () => ({
  useReducedMotion: () => false,
  useScreenReaderEnabled: () => false,
}));

function props(state: PairingState, overrides: Partial<PairingViewProps> = {}): PairingViewProps {
  return {
    role: 'main',
    state,
    permission: 'granted',
    offline: false,
    onRequestPermission: jest.fn(),
    onOpenSettings: jest.fn(),
    onNext: jest.fn(),
    onCode: jest.fn(),
    onParts: jest.fn(),
    readText: jest.fn().mockResolvedValue(''),
    onShareFrames: jest.fn(),
    onFinish: jest.fn(),
    onRetry: jest.fn(),
    onCancel: jest.fn(),
    onClose: jest.fn(),
    renderCamera: () => <Text testID="camera">camera</Text>,
    ...overrides,
  };
}

const parts = ['vgp1:1/2:AAAA', 'vgp1:2/2:BBBB'];

describe('PairingView', () => {
  it('shows progress while getting ready', async () => {
    await render(<PairingView {...props({ kind: 'starting' })} />);
    expect(screen.getByText(copy.pairing.starting)).toBeTruthy();
    expect(screen.getByText(copy.pairing.startingBody)).toBeTruthy();
  });

  it('shows the commit frames with a Next button on the owner phone', async () => {
    const view = props({ kind: 'show', step: 'commit', parts });
    await render(<PairingView {...view} />);
    expect(screen.getByText(copy.pairing.showCommitTitle)).toBeTruthy();
    expect(screen.getByTestId('frame-qr')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('pair-next'));
    expect(view.onNext).toHaveBeenCalled();
  });

  it('scans with the camera and says how many parts have arrived', async () => {
    await render(<PairingView {...props({ kind: 'scan', step: 'reply', have: 1, total: 3 })} />);
    expect(screen.getByTestId('camera')).toBeTruthy();
    expect(screen.getByText(copy.pairing.scanProgress(1, 3))).toBeTruthy();
  });

  it('offers the text path next to the camera', async () => {
    const view = props({ kind: 'scan', step: 'commit', have: 0, total: 0 }, { role: 'guardian' });
    await render(<PairingView {...view} />);
    await fireEvent.changeText(screen.getByTestId('pair-paste'), 'vgp1:1/1:COMMIT');
    await fireEvent.press(screen.getByTestId('pair-paste-submit'));
    expect(view.onParts).toHaveBeenCalledWith(['vgp1:1/1:COMMIT']);
  });

  it('explains a denied camera and keeps the text path', async () => {
    const view = props(
      { kind: 'scan', step: 'commit', have: 0, total: 0 },
      { role: 'guardian', permission: 'denied' },
    );
    await render(<PairingView {...view} />);
    expect(screen.queryByTestId('camera')).toBeNull();
    expect(screen.getByText(copy.pairing.cameraDeniedTitle)).toBeTruthy();
    await fireEvent.press(screen.getByText(copy.pairing.openSettings));
    expect(view.onOpenSettings).toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId('pair-paste'), 'vgp1:1/1:COMMIT');
    await fireEvent.press(screen.getByTestId('pair-paste-submit'));
    expect(view.onParts).toHaveBeenCalledWith(['vgp1:1/1:COMMIT']);
  });

  it('asks for the camera when permission is not decided yet', async () => {
    const view = props(
      { kind: 'scan', step: 'commit', have: 0, total: 0 },
      { role: 'guardian', permission: 'undetermined' },
    );
    await render(<PairingView {...view} />);
    await fireEvent.press(screen.getByText(copy.pairing.cameraAsk));
    expect(view.onRequestPermission).toHaveBeenCalled();
  });

  it('shows the reveal frames to the owner before the digits', async () => {
    const view = props({ kind: 'show', step: 'reveal', parts });
    await render(<PairingView {...view} />);
    expect(screen.getByText(copy.pairing.showRevealTitle)).toBeTruthy();
    expect(screen.getByTestId('frame-qr')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('pair-next'));
    expect(view.onNext).toHaveBeenCalled();
  });

  it('only points at the signer window while the digits are up, and shows no digits or answers', async () => {
    await render(<PairingView {...props({ kind: 'compare' })} />);
    expect(screen.getByTestId('pair-compare')).toBeTruthy();
    expect(screen.getByText(copy.pairing.compareWaiting)).toBeTruthy();
    expect(screen.queryByTestId('pair-code')).toBeNull();
    expect(screen.queryByTestId('pair-matches')).toBeNull();
    expect(screen.queryByTestId('pair-differs')).toBeNull();
    expect(screen.queryByTestId('frame-qr')).toBeNull();
  });

  it('shows the vault plan to the guardian and waits for the owner to continue', async () => {
    const view = props({
      kind: 'plan',
      parts,
      salt: '0xab',
      peer: {
        role: 'main',
        own: '0x1',
        peer: '0x2',
        peerLabel: 'Pixel',
        chainId: '84532',
        cooldownSecs: 86_400,
        expirationSecs: 604_800,
        createdAt: '1',
      },
    });
    await render(<PairingView {...view} />);
    expect(screen.getByText(copy.pairing.planTitle)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('pair-finish'));
    expect(view.onFinish).toHaveBeenCalled();
  });

  it('confirms the guardian joined', async () => {
    const view = props(
      {
        kind: 'done',
        result: {
          role: 'guardian',
          vault: {
            chainId: '84532',
            safe: '0x1',
            delay: '0x2',
            canceller: '0x3',
            guardian: '0x4',
            owner: '0x5',
          },
        },
      },
      { role: 'guardian' },
    );
    await render(<PairingView {...view} />);
    expect(screen.getByText(copy.pairing.joinedTitle)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('pair-close'));
    expect(view.onClose).toHaveBeenCalled();
  });

  it('says nothing was saved when the digits differ', async () => {
    const view = props({ kind: 'mismatch' });
    await render(<PairingView {...view} />);
    expect(screen.getByText(copy.pairing.mismatchTitle)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('pair-retry'));
    expect(view.onRetry).toHaveBeenCalled();
  });

  it('explains an expired request and offers to start again', async () => {
    const view = props({ kind: 'failed', reason: 'expired' });
    await render(<PairingView {...view} />);
    expect(screen.getByText(copy.pairing.failed.expired.title)).toBeTruthy();
    expect(screen.getByText(copy.pairing.failed.expired.body)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('pair-retry'));
    expect(view.onRetry).toHaveBeenCalled();
  });

  it('says so when it was cancelled', async () => {
    const view = props({ kind: 'cancelled' });
    await render(<PairingView {...view} />);
    expect(screen.getByText(copy.pairing.cancelledTitle)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('pair-close'));
    expect(view.onClose).toHaveBeenCalled();
  });

  it('warns when offline without blocking the exchange', async () => {
    await render(
      <PairingView {...props({ kind: 'show', step: 'commit', parts }, { offline: true })} />,
    );
    expect(screen.getByText(copy.pairing.offlineTitle)).toBeTruthy();
    expect(screen.getByTestId('pair-next')).toBeTruthy();
  });

  it('backs out through the header', async () => {
    const view = props({ kind: 'show', step: 'commit', parts });
    await render(<PairingView {...view} />);
    await fireEvent.press(screen.getByTestId('nav-back'));
    expect(view.onCancel).toHaveBeenCalled();
  });
});
