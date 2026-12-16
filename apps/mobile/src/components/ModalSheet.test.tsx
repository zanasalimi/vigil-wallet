import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { BackHandler, Pressable, Text } from 'react-native';

import { ModalSheet } from './ModalSheet';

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
