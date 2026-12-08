import type { NotificationPermission, NotificationsPort } from './port';
import { actionFor, alertsOff, turnOn } from './permission';

function port(first: NotificationPermission, afterAsk: NotificationPermission) {
  const calls: string[] = [];
  const value: NotificationsPort = {
    platform: 'android',
    permission: () => Promise.resolve(first),
    request: () => {
      calls.push('request');
      return Promise.resolve(afterAsk);
    },
    token: () => Promise.resolve(null),
    openSettings: () => {
      calls.push('settings');
    },
    showAlertNotification: () => Promise.resolve(),
  };
  return { value, calls };
}

describe('permission', () => {
  it.each([
    ['granted', 'none'],
    ['unsupported', 'none'],
    ['ask', 'ask'],
    ['settings', 'open-settings'],
  ] as const)('%s offers %s', (state, action) => {
    expect(actionFor(state)).toBe(action);
  });

  it('shows the banner for everything except granted', () => {
    expect(alertsOff('granted')).toBe(false);
    expect(alertsOff('ask')).toBe(true);
    expect(alertsOff('settings')).toBe(true);
    expect(alertsOff('unsupported')).toBe(true);
  });

  it('asks the system first and reports the answer', async () => {
    const { value, calls } = port('ask', 'granted');
    expect(await turnOn(value)).toBe('granted');
    expect(calls).toEqual(['request']);
  });

  it('keeps asking only while the system will, then sends the user to settings', async () => {
    const first = port('ask', 'settings');
    expect(await turnOn(first.value)).toBe('settings');
    const second = port('settings', 'settings');
    await turnOn(second.value);
    expect(second.calls).toEqual(['settings']);
  });

  it('does nothing when it is already on', async () => {
    const { value, calls } = port('granted', 'granted');
    await turnOn(value);
    expect(calls).toEqual([]);
  });
});
