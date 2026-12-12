import { alertNotification } from './content';
import {
  createExpoNotifications,
  createExpoWakeEvents,
  type NotificationsModule,
  type WakeModule,
} from './expoNotifications';

interface Permission {
  granted: boolean;
  canAskAgain: boolean;
}

function fake(initial: Permission, afterAsk: Permission = initial) {
  const calls: string[] = [];
  let current = initial;
  const module: NotificationsModule = {
    AndroidImportance: { HIGH: 4 },
    AndroidNotificationVisibility: { PUBLIC: 1 },
    getPermissionsAsync: () => Promise.resolve(current),
    requestPermissionsAsync: () => {
      calls.push('request');
      current = afterAsk;
      return Promise.resolve(current);
    },
    getExpoPushTokenAsync: (options) => {
      calls.push(`token:${options.projectId}`);
      return Promise.resolve({ type: 'expo', data: 'ExponentPushToken[abc]' });
    },
    setNotificationChannelAsync: (id, channel) => {
      calls.push(`channel:${id}:${channel.name}:${String(channel.importance)}`);
      calls.push(`lock:${String(channel.lockscreenVisibility)}`);
      return Promise.resolve(null);
    },
    scheduleNotificationAsync: (request) => {
      calls.push(`schedule:${JSON.stringify(request)}`);
      return Promise.resolve('id');
    },
  };
  return { module, calls };
}

const options = (module: NotificationsModule, platform: 'android' | 'ios' = 'android') => ({
  module,
  platform,
  projectId: 'project-1',
  openSettings: jest.fn(),
});

describe('createExpoNotifications', () => {
  it.each([
    [{ granted: true, canAskAgain: true }, 'granted'],
    [{ granted: false, canAskAgain: true }, 'ask'],
    [{ granted: false, canAskAgain: false }, 'settings'],
  ] as const)('maps %j to %s', async (state, expected) => {
    const { module } = fake(state);
    await expect(createExpoNotifications(options(module)).permission()).resolves.toBe(expected);
  });

  it('shows the system prompt only on request and reports the answer', async () => {
    const { module, calls } = fake(
      { granted: false, canAskAgain: true },
      { granted: true, canAskAgain: true },
    );
    const port = createExpoNotifications(options(module));
    await port.permission();
    expect(calls).toEqual([]);
    await expect(port.request()).resolves.toBe('granted');
    expect(calls).toContain('request');
  });

  it('creates the high importance channel before asking, so Android 13 lists it', async () => {
    const { module, calls } = fake({ granted: false, canAskAgain: true });
    await createExpoNotifications(options(module)).request();
    expect(calls[0]).toBe(
      `channel:${alertNotification.channelId}:${alertNotification.channelName}:4`,
    );
    expect(calls[1]).toBe('lock:1');
  });

  it('does not touch channels on iOS', async () => {
    const { module, calls } = fake({ granted: false, canAskAgain: true });
    await createExpoNotifications(options(module, 'ios')).request();
    expect(calls).toEqual(['request']);
  });

  it('gives the token only once permission is granted', async () => {
    const denied = fake({ granted: false, canAskAgain: true });
    await expect(createExpoNotifications(options(denied.module)).token()).resolves.toBeNull();
    expect(denied.calls).toEqual([]);

    const granted = fake({ granted: true, canAskAgain: true });
    await expect(createExpoNotifications(options(granted.module)).token()).resolves.toBe(
      'ExponentPushToken[abc]',
    );
    expect(granted.calls).toEqual(['token:project-1']);
  });

  it('has no token without a project id', async () => {
    const { module, calls } = fake({ granted: true, canAskAgain: true });
    const port = createExpoNotifications({ ...options(module), projectId: null });
    await expect(port.token()).resolves.toBeNull();
    expect(calls).toEqual([]);
  });

  it('posts the fixed text immediately and nothing else', async () => {
    const { module, calls } = fake({ granted: true, canAskAgain: true });
    await createExpoNotifications(options(module)).showAlertNotification();
    const scheduled = calls.filter((call) => call.startsWith('schedule:'));
    expect(scheduled).toHaveLength(1);
    expect(JSON.parse(scheduled[0]?.slice('schedule:'.length) ?? 'null')).toEqual({
      content: { title: alertNotification.title, body: alertNotification.body },
      trigger: { channelId: alertNotification.channelId },
    });
  });

  it('forwards openSettings', () => {
    const { module } = fake({ granted: true, canAskAgain: true });
    const settings = options(module);
    createExpoNotifications(settings).openSettings();
    expect(settings.openSettings).toHaveBeenCalledTimes(1);
  });
});

describe('createExpoWakeEvents', () => {
  function listeners() {
    const received = new Set<(event: unknown) => void>();
    const responses = new Set<(event: unknown) => void>();
    let last: unknown = null;
    let cleared = 0;
    const module: WakeModule = {
      addNotificationReceivedListener: (listener) => {
        received.add(listener);
        return {
          remove: () => {
            received.delete(listener);
          },
        };
      },
      addNotificationResponseReceivedListener: (listener) => {
        responses.add(listener);
        return {
          remove: () => {
            responses.delete(listener);
          },
        };
      },
      getLastNotificationResponseAsync: () => Promise.resolve(last),
      clearLastNotificationResponseAsync: () => {
        cleared += 1;
        last = null;
        return Promise.resolve();
      },
    };
    return {
      module,
      received,
      responses,
      setLast: (value: unknown) => {
        last = value;
      },
      cleared: () => cleared,
    };
  }

  it('wakes without handing the notification over', () => {
    const { module, received } = listeners();
    const seen = jest.fn();
    const stop = createExpoWakeEvents(module).onWake(seen);
    received.forEach((listener) => {
      listener({ request: { content: { title: 'Drain 0xabc now' } } });
    });
    expect(seen).toHaveBeenCalledWith();
    stop();
    expect(received.size).toBe(0);
  });

  it('reports a tap without its content and unsubscribes', () => {
    const { module, responses } = listeners();
    const seen = jest.fn();
    const stop = createExpoWakeEvents(module).onTap(seen);
    responses.forEach((listener) => {
      listener({ notification: { request: { content: { data: { url: 'vigil://evil' } } } } });
    });
    expect(seen).toHaveBeenCalledWith();
    stop();
    expect(responses.size).toBe(0);
  });

  it('knows a launch started from a tap, and only once', async () => {
    const { module, setLast, cleared } = listeners();
    const events = createExpoWakeEvents(module);
    await expect(events.launchedByTap()).resolves.toBe(false);
    setLast({ notification: {} });
    await expect(events.launchedByTap()).resolves.toBe(true);
    expect(cleared()).toBe(1);
    await expect(events.launchedByTap()).resolves.toBe(false);
  });
});
