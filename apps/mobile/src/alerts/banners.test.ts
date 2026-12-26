import { alertsCopy } from '../copy/alerts';
import { bannersFor, type BannerInput } from './banners';
import type { AlertsState } from './controller';

const state: AlertsState = {
  loaded: true,
  checking: false,
  feed: 'ok',
  watcher: { status: 'current', lagMs: 1000 },
  lastCheckedMs: 1,
  gap: false,
  openCount: 0,
  redOpen: 0,
};

const input = (overrides: Partial<BannerInput> = {}): BannerInput => ({
  state,
  permission: 'granted',
  ...overrides,
});

describe('bannersFor', () => {
  it('shows nothing when everything is working', () => {
    expect(bannersFor(input())).toEqual([]);
  });

  it('says alerts are off when notifications are not allowed, but not in a build without them', () => {
    expect(bannersFor(input({ permission: 'ask' }))[0]).toMatchObject({
      id: 'permission',
      title: alertsCopy.permission.title,
      action: 'turn-on',
    });
    expect(bannersFor(input({ permission: 'settings' }))[0]?.action).toBe('turn-on');
    const unsupported = bannersFor(input({ permission: 'unsupported' }))[0];
    expect(unsupported?.id).toBe('permission');
    expect(unsupported?.action).toBeUndefined();
  });

  it('raises no permission banner before the system has said what the permission is', () => {
    expect(bannersFor(input({ permission: null }))).toEqual([]);
  });

  it('warns that alerts may be late with how long ago the watcher reported', () => {
    const late: AlertsState = { ...state, watcher: { status: 'late', lagMs: 5 * 60_000 } };
    expect(bannersFor(input({ state: late }))[0]).toMatchObject({
      id: 'late',
      variant: 'warning',
      title: alertsCopy.watcher.lateTitle,
      message: alertsCopy.watcher.lateBody('5 min'),
    });
  });

  it('counts a long silence in days, not in minutes', () => {
    const late: AlertsState = { ...state, watcher: { status: 'late', lagMs: 76_254 * 60_000 } };
    expect(bannersFor(input({ state: late }))[0]).toMatchObject({
      message: alertsCopy.watcher.lateBody('52 days'),
    });
  });

  it('says limited protection when the feed has been out of reach, and not also "late"', () => {
    const limited: AlertsState = {
      ...state,
      feed: 'limited',
      watcher: { status: 'late', lagMs: 9 * 60_000 },
    };
    const found = bannersFor(input({ state: limited }));
    expect(found.map((banner) => banner.id)).toEqual(['limited']);
    expect(found[0]).toMatchObject({ variant: 'limited-protection' });
  });

  it('offers a review of approvals when alerts may have been missed', () => {
    expect(bannersFor(input({ state: { ...state, gap: true } }))[0]).toMatchObject({
      id: 'gap',
      title: alertsCopy.missed.title,
      action: 'review-approvals',
    });
  });

  it('keeps the banners in a stable order', () => {
    const many = bannersFor(
      input({
        state: {
          ...state,
          gap: true,
          watcher: { status: 'late', lagMs: 3 * 60_000 },
        },
        permission: 'ask',
      }),
    );
    expect(many.map((banner) => banner.id)).toEqual(['late', 'gap', 'permission']);
  });
});
