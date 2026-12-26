import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { haptic } from '../../components/haptics';
import type { WaitingRead } from '../requests';
import { RequestWaitingSheet } from './RequestWaitingSheet';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../components/useReducedMotion', () => ({
  useReducedMotion: () => false,
  useScreenReaderEnabled: () => false,
}));

jest.mock('../../components/haptics', () => ({ haptic: jest.fn() }));

// The sheet and its springs render slowly on a busy machine.
jest.setTimeout(30_000);

const read: WaitingRead = {
  topic: 't',
  id: 7,
  domain: 'app.uniswap.org',
  chainId: 8453,
  startedAtMs: 0,
};

function setup() {
  const onCancel = jest.fn();
  const onRetry = jest.fn();
  return {
    onCancel,
    onRetry,
    view: <RequestWaitingSheet read={read} onCancel={onCancel} onRetry={onRetry} />,
  };
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('RequestWaitingSheet', () => {
  it('opens by saying whose request it is opening, with Cancel and nothing else', async () => {
    const { view } = setup();
    await render(view);
    expect(screen.getByText('Opening app.uniswap.org\u2019s request')).toBeOnTheScreen();
    expect(screen.getByText('Cancel')).toBeOnTheScreen();
    expect(screen.queryByText('Try again')).toBeNull();
  });

  it('moves to Checking once 2 seconds have passed', async () => {
    const { view } = setup();
    await render(view);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2100);
    });
    expect(screen.getByText('Checking app.uniswap.org\u2019s request')).toBeOnTheScreen();
  });

  it('shows the check and Ready to review with a success tap, and no buttons', async () => {
    const { onCancel, onRetry } = setup();
    await render(<RequestWaitingSheet read={read} onCancel={onCancel} onRetry={onRetry} ready />);
    expect(screen.getByText('Ready to review')).toBeOnTheScreen();
    expect(screen.getByText('The request is open. Check it before you sign.')).toBeOnTheScreen();
    expect(screen.getByTestId('request-ready-check')).toBeOnTheScreen();
    expect(screen.queryByText('Cancel')).toBeNull();
    expect(haptic).toHaveBeenCalledWith('success');
  });

  it('says what it waits for after 2 seconds, and that nothing was signed', async () => {
    const { view } = setup();
    await render(view);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2100);
    });
    expect(
      screen.getByText('Waiting for Base to answer. Nothing has been signed.'),
    ).toBeOnTheScreen();
  });

  it('offers Keep waiting, Try again and Cancel after 10 seconds, naming who is slow', async () => {
    const { view, onCancel, onRetry } = setup();
    await render(view);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10100);
    });
    expect(screen.getByText('Base is taking longer than usual')).toBeOnTheScreen();
    expect(
      screen.getByText('Nothing has been signed. Keep waiting, try again, or cancel.'),
    ).toBeOnTheScreen();
    await act(async () => {
      await fireEvent.press(screen.getByText('Try again'));
    });
    expect(onRetry).toHaveBeenCalledWith('t', 7);
    await act(async () => {
      await fireEvent.press(screen.getByText('Cancel'));
    });
    expect(onCancel).toHaveBeenCalledWith('t', 7);
  });

  it('says Still waiting after Keep waiting, and starts the ladder over', async () => {
    const { view } = setup();
    await render(view);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10100);
    });
    await act(async () => {
      await fireEvent.press(screen.getByText('Keep waiting'));
    });
    expect(screen.getByText('Still waiting')).toBeOnTheScreen();
    expect(screen.queryByText('Try again')).toBeNull();
  });

  it('cancels when it is dismissed, so no request is left waiting unseen', async () => {
    const { view, onCancel } = setup();
    await render(view);
    await act(async () => {
      await fireEvent.press(screen.getByTestId('request-waiting-cancel'));
    });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
