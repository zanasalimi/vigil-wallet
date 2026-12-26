import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { BackHandler, Pressable, Text } from 'react-native';

import { sheetBehind } from '../motion/sheetBehind';
import { ModalSheet } from './ModalSheet';
import { useModalOpen } from './modalOpen';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

function Closer({ onClosed }: { onClosed: () => void }) {
  return (
    <ModalSheet onClosed={onClosed}>
      {(dismiss) => (
        <Pressable
          onPress={() => {
            dismiss();
            dismiss();
          }}
        >
          <Text>Close</Text>
        </Pressable>
      )}
    </ModalSheet>
  );
}

describe('ModalSheet', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('tells the screen under it that a sheet covers the app, until it goes', async () => {
    const seen: boolean[] = [];
    function Probe() {
      seen.push(useModalOpen());
      return null;
    }
    await render(<Probe />);
    expect(seen.at(-1)).toBe(false);
    const sheet = await render(
      <ModalSheet onClosed={jest.fn()}>{() => <Text>Send</Text>}</ModalSheet>,
    );
    expect(seen.at(-1)).toBe(true);
    await sheet.unmount();
    expect(seen.at(-1)).toBe(false);
  });

  it('shows what the route renders', async () => {
    await render(<ModalSheet onClosed={jest.fn()}>{() => <Text>Receive</Text>}</ModalSheet>);
    expect(screen.getByText('Receive')).toBeOnTheScreen();
  });

  it('lets the route leave once the sheet has gone, however many times it is asked', async () => {
    const onClosed = jest.fn();
    await render(<Closer onClosed={onClosed} />);
    await fireEvent.press(screen.getByText('Close'));
    expect(onClosed).not.toHaveBeenCalled();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('lowers the screen underneath as the sheet opens and releases it when it closes', async () => {
    const onClosed = jest.fn();
    const { unmount } = await render(<Closer onClosed={onClosed} />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });
    expect(sheetBehind.value).toBeCloseTo(1, 1);
    await unmount();
    expect(sheetBehind.value).toBe(0);
  });

  it('takes the system Back as a dismissal', async () => {
    let pressBack: (() => boolean) | undefined;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_name, handler) => {
      pressBack = () => handler(undefined as never) === true;
      return { remove: jest.fn() };
    });
    const onClosed = jest.fn();
    await render(<ModalSheet onClosed={onClosed}>{() => <Text>Send</Text>}</ModalSheet>);
    let handled = false;
    await act(async () => {
      handled = pressBack?.() ?? false;
      await jest.advanceTimersByTimeAsync(2000);
    });
    expect(handled).toBe(true);
    expect(onClosed).toHaveBeenCalledTimes(1);
  });
});
