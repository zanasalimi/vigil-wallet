import { render } from '@testing-library/react-native';

import type { WakeEvents } from './port';
import { createTapInbox } from './tapInbox';
import { useTapCapture } from './useTapCapture';

function events(launched: boolean) {
  let tap: (() => void) | null = null;
  const unsubscribe = jest.fn();
  const value: WakeEvents = {
    onWake: () => () => undefined,
    onTap: (listener) => {
      tap = listener;
      return unsubscribe;
    },
    launchedByTap: () => Promise.resolve(launched),
  };
  return { value, tap: () => tap?.(), unsubscribe };
}

function Probe({
  wakes,
  inbox,
}: {
  wakes: WakeEvents | null;
  inbox: ReturnType<typeof createTapInbox>;
}) {
  useTapCapture(wakes, inbox);
  return null;
}

describe('useTapCapture', () => {
  it('keeps a tap that arrives while the phone is locked', async () => {
    const { value, tap } = events(false);
    const inbox = createTapInbox();
    await render(<Probe wakes={value} inbox={inbox} />);
    tap();
    expect(inbox.take()).toBe(true);
  });

  it('keeps the tap that launched the app', async () => {
    const { value } = events(true);
    const inbox = createTapInbox();
    await render(<Probe wakes={value} inbox={inbox} />);
    expect(inbox.take()).toBe(true);
  });

  it('keeps nothing when the app was opened normally', async () => {
    const { value } = events(false);
    const inbox = createTapInbox();
    await render(<Probe wakes={value} inbox={inbox} />);
    expect(inbox.take()).toBe(false);
  });

  it('does nothing without a notification service, and unsubscribes on unmount', async () => {
    const inbox = createTapInbox();
    await render(<Probe wakes={null} inbox={inbox} />);
    expect(inbox.take()).toBe(false);
    const { value, unsubscribe } = events(false);
    const view = await render(<Probe wakes={value} inbox={inbox} />);
    await view.unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});
