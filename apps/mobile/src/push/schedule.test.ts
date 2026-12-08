import { createStore } from '../store/store';
import type { NotificationPermission, NotificationsPort } from './port';
import {
  createPushRegistrar,
  nextRenewalMs,
  renewVaultWatches,
  type PushSchedule,
} from './schedule';

const day = 86_400_000;

describe('nextRenewalMs', () => {
  it('lands between 20 and 30 days out, so it is random but never late', () => {
    expect(nextRenewalMs(0, () => 0)).toBe(20 * day);
    expect(nextRenewalMs(0, () => 0.999999)).toBeLessThan(30 * day);
  });
});

function port(permission: NotificationPermission, token: string | null = 'tok') {
  const value: NotificationsPort = {
    platform: 'ios',
    permission: () => Promise.resolve(permission),
    request: () => Promise.resolve(permission),
    token: () => Promise.resolve(token),
    openSettings: () => undefined,
    showAlertNotification: () => Promise.resolve(),
  };
  return value;
}

describe('createPushRegistrar', () => {
  const setup = (permission: NotificationPermission, ok = true, token: string | null = 'tok') => {
    const clock = { now: 1000 };
    const schedule = createStore<PushSchedule>({ nextAtMs: null });
    const register = jest.fn(() =>
      Promise.resolve(
        ok ? ({ ok: true } as const) : ({ ok: false, reason: 'unavailable' } as const),
      ),
    );
    const registrar = createPushRegistrar({
      port: port(permission, token),
      register,
      schedule,
      nowMs: () => clock.now,
      random: () => 0,
    });
    return { registrar, register, schedule, clock };
  };

  it('registers the token with the platform and plans the next time', async () => {
    const { registrar, register, schedule } = setup('granted');
    expect(await registrar.ensure()).toBe('registered');
    expect(register).toHaveBeenCalledWith({ token: 'tok', platform: 'ios' });
    expect(schedule.get().nextAtMs).toBe(1000 + 20 * day);
  });

  it('does nothing again until it is due', async () => {
    const { registrar, register, clock } = setup('granted');
    await registrar.ensure();
    clock.now += 10 * day;
    expect(await registrar.ensure()).toBe('not-due');
    clock.now += 11 * day;
    expect(await registrar.ensure()).toBe('registered');
    expect(register).toHaveBeenCalledTimes(2);
  });

  it('asks nothing of the server without permission', async () => {
    const { registrar, register } = setup('settings');
    expect(await registrar.ensure()).toBe('no-permission');
    expect(register).not.toHaveBeenCalled();
  });

  it('tries again next time when the server did not answer', async () => {
    const { registrar, schedule } = setup('granted', false);
    expect(await registrar.ensure()).toBe('failed');
    expect(schedule.get().nextAtMs).toBeNull();
  });

  it('does not register when the service has no token', async () => {
    const { registrar, register } = setup('granted', true, null);
    expect(await registrar.ensure()).toBe('failed');
    expect(register).not.toHaveBeenCalled();
  });
});

describe('renewVaultWatches', () => {
  const safe = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed' as const;
  const delay = '0x1111111111111111111111111111111111111111' as const;
  const vault = { chainId: 84532, safe, delay };
  const key = `84532|${safe.toLowerCase()}`;

  it('registers a vault that has no entry and records when to renew it', async () => {
    const watch = jest.fn(() => Promise.resolve({ ok: true } as const));
    const next = await renewVaultWatches({
      vaults: [vault],
      watches: [],
      watch,
      nowMs: 5,
      random: () => 0,
    });
    expect(watch).toHaveBeenCalledWith(vault);
    expect(next).toEqual([{ key, nextAtMs: 5 + 20 * day }]);
  });

  it('leaves a vault alone until it is due', async () => {
    const watch = jest.fn(() => Promise.resolve({ ok: true } as const));
    const watches = [{ key, nextAtMs: 100 }];
    const next = await renewVaultWatches({
      vaults: [vault],
      watches,
      watch,
      nowMs: 50,
      random: () => 0,
    });
    expect(watch).not.toHaveBeenCalled();
    expect(next).toEqual(watches);
  });

  it('keeps a failed vault due so the next run tries again', async () => {
    const watch = jest.fn(() => Promise.resolve({ ok: false, reason: 'unavailable' } as const));
    const next = await renewVaultWatches({
      vaults: [vault],
      watches: [],
      watch,
      nowMs: 5,
      random: () => 0,
    });
    expect(next).toEqual([]);
  });

  it('forgets the entry of a vault that is gone', async () => {
    const watch = jest.fn(() => Promise.resolve({ ok: true } as const));
    const next = await renewVaultWatches({
      vaults: [],
      watches: [{ key, nextAtMs: 100 }],
      watch,
      nowMs: 5,
      random: () => 0,
    });
    expect(next).toEqual([]);
  });
});
