import { render } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';

import { rereadMs, useReread } from './useReread';

function Probe({ read }: { read: () => Promise<void> }) {
  useReread(read);
  return null;
}

describe('useReread', () => {
  let listener: ((next: AppStateStatus) => void) | null = null;

  beforeEach(() => {
    jest.useFakeTimers();
    listener = null;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
      listener = handler;
      return { remove: () => undefined };
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('reads again on a fixed beat while the screen is open', async () => {
    const read = jest.fn(() => Promise.resolve());
    await render(<Probe read={read} />);
    expect(read).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(rereadMs);
    expect(read).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(rereadMs);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('never starts a read while the last one is still running', async () => {
    const gate = Promise.withResolvers<undefined>();
    const read = jest.fn(() => gate.promise);
    await render(<Probe read={read} />);
    await jest.advanceTimersByTimeAsync(rereadMs * 3);
    expect(read).toHaveBeenCalledTimes(1);
    gate.resolve(undefined);
    await jest.advanceTimersByTimeAsync(rereadMs);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('reads nothing while the app is in the background, and reads at once on return', async () => {
    const read = jest.fn(() => Promise.resolve());
    await render(<Probe read={read} />);
    listener?.('background');
    await jest.advanceTimersByTimeAsync(rereadMs * 2);
    expect(read).not.toHaveBeenCalled();
    listener?.('active');
    await jest.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('stops reading once the screen closes', async () => {
    const read = jest.fn(() => Promise.resolve());
    const view = await render(<Probe read={read} />);
    await view.unmount();
    await jest.advanceTimersByTimeAsync(rereadMs * 2);
    expect(read).not.toHaveBeenCalled();
  });
});
