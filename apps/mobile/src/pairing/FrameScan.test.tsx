import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Text } from 'react-native';

import { copy } from '../copy/copy';
import { FrameScan, type FrameScanProps } from './FrameScan';

let feed: (data: string) => void = () => undefined;

function setup(overrides: Partial<FrameScanProps> = {}): FrameScanProps {
  return {
    title: 'Scan',
    permission: 'granted',
    onRequestPermission: jest.fn(),
    onOpenSettings: jest.fn(),
    renderCamera: (onCode): ReactNode => {
      feed = onCode;
      return <Text>camera</Text>;
    },
    readText: jest.fn().mockResolvedValue(''),
    onFrame: jest.fn(),
    ...overrides,
  };
}

describe('FrameScan', () => {
  it('hands over the parts once every one has been seen, in order', async () => {
    const props = setup();
    await render(<FrameScan {...props} />);
    await act(() => {
      feed('vgp1:2/2:BBBB');
    });
    expect(screen.getByText(copy.pairing.scanProgress(1, 2))).toBeOnTheScreen();
    expect(props.onFrame).not.toHaveBeenCalled();
    await act(() => {
      feed('vgp1:1/2:AAAA');
    });
    expect(props.onFrame).toHaveBeenCalledWith(['vgp1:1/2:AAAA', 'vgp1:2/2:BBBB']);
  });

  it('ignores a code that is not part of a frame', async () => {
    const props = setup();
    await render(<FrameScan {...props} />);
    await act(() => {
      feed('https://example.com');
    });
    expect(props.onFrame).not.toHaveBeenCalled();
    expect(screen.getByText(copy.pairing.scanHint)).toBeOnTheScreen();
  });

  it('takes a frame typed or pasted into its field, one part per word', async () => {
    const props = setup();
    await render(<FrameScan {...props} />);
    await fireEvent.changeText(
      screen.getByTestId('frame-scan-paste'),
      'vgp1:1/2:AAAA\nvgp1:2/2:BBBB',
    );
    await fireEvent.press(screen.getByTestId('frame-scan-paste-submit'));
    expect(props.onFrame).toHaveBeenCalledWith(['vgp1:1/2:AAAA', 'vgp1:2/2:BBBB']);
  });

  it('ignores typed text that is not part of a frame', async () => {
    const props = setup();
    await render(<FrameScan {...props} />);
    await fireEvent.changeText(screen.getByTestId('frame-scan-paste'), 'https://example.com');
    await fireEvent.press(screen.getByTestId('frame-scan-paste-submit'));
    expect(props.onFrame).not.toHaveBeenCalled();
  });

  it('asks for the camera and still offers paste while undecided', async () => {
    const props = setup({ permission: 'undetermined' });
    await render(<FrameScan {...props} />);
    await fireEvent.press(screen.getByText(copy.pairing.cameraAsk));
    expect(props.onRequestPermission).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('frame-scan-paste')).toBeOnTheScreen();
  });

  it('sends the user to settings when the camera is denied, and keeps paste', async () => {
    const props = setup({ permission: 'denied' });
    await render(<FrameScan {...props} />);
    await fireEvent.press(screen.getByText(copy.pairing.openSettings));
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('frame-scan-paste')).toBeOnTheScreen();
  });
});
