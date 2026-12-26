import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import type { CameraAccess } from '../../camera/useCameraAccess';
import { scanCopy } from '../../copy/scan';
import { addressFromCode, WatchScanStep } from './WatchScanStep';

const address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';

async function mount(access: CameraAccess, ready = true) {
  const handlers = {
    onRequestPermission: jest.fn(),
    onOpenSettings: jest.fn(),
    onAddress: jest.fn(),
    onPaste: jest.fn(),
  };
  let feed: (data: string) => void = () => undefined;
  await render(
    <WatchScanStep
      access={access}
      ready={ready}
      {...handlers}
      renderCamera={(onCode) => {
        feed = onCode;
        return <Text>camera</Text>;
      }}
    />,
  );
  return {
    ...handlers,
    feed: (data: string) => {
      feed(data);
    },
  };
}

describe('addressFromCode', () => {
  it.each([
    [address, address],
    [`ethereum:${address}`, address],
    [`ethereum:${address}@11155111`, address],
  ])('reads %s', (raw, expected) => {
    expect(addressFromCode(raw)).toBe(expected);
  });

  it.each(['wc:abc@2?relay-protocol=irn', 'hello', '0x123', `ethereum:${address}/transfer`])(
    'ignores %s',
    (raw) => {
      expect(addressFromCode(raw)).toBeNull();
    },
  );
});

describe('WatchScanStep', () => {
  it('stays blank until the system has answered', async () => {
    await mount('undetermined', false);
    expect(screen.queryByText('camera')).toBeNull();
  });

  it('asks for the camera when it was not asked yet, and offers paste', async () => {
    const { onRequestPermission, onPaste } = await mount('undetermined');
    expect(screen.getByTestId('permission-state')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('watch-scan-paste'));
    expect(onPaste).toHaveBeenCalledTimes(1);
    expect(onRequestPermission).not.toHaveBeenCalled();
  });

  it('sends a blocked camera to the settings and keeps paste as the way round', async () => {
    const { onOpenSettings } = await mount('denied-blocked');
    expect(screen.queryByTestId('watch-scan-paste')).toBeNull();
    await fireEvent.press(screen.getByText('Open settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('hands over the first address it reads once, and ignores other codes', async () => {
    const { feed, onAddress } = await mount('granted');
    expect(screen.getByText(scanCopy.hint)).toBeOnTheScreen();
    feed('wc:abc@2?relay-protocol=irn');
    expect(onAddress).not.toHaveBeenCalled();
    feed(`ethereum:${address}`);
    feed(address);
    expect(onAddress).toHaveBeenCalledTimes(1);
    expect(onAddress).toHaveBeenCalledWith(address);
  });
});
