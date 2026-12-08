import { alertsCopy } from '../copy/alerts';
import { bannersFor, type BannerInput } from './banners';
import type { AlertsState } from './controller';
import type { Alert } from './types';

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

const red: Alert = {
  key: 'k',
  kind: 'contract_hacked',
  level: 'red',
  chainId: 1,
  address: '0x52908400098527886E0F7030069857D2E4169EE7',
  role: 'spender',
  nonce: '',
  flagId: '1',
  blockNumber: 1n,
  facts: {},
  state: 'open',
  count: 1,
  firstSeenMs: 0,
  lastSeenMs: 0,
  handledAtMs: null,
  expectedUntilMs: null,
};

const input = (overrides: Partial<BannerInput> = {}): BannerInput => ({
  state,
  permission: 'granted',
  topRed: null,
  surface: 'home',
  ...overrides,
});

describe('bannersFor', () => {
  it('shows nothing when everything is working', () => {
    expect(bannersFor(input())).toEqual([]);
  });

  it('shows the danger banner on Home while a red alert is open, never dismissible', () => {
    const [banner] = bannersFor(
      input({ state: { ...state, openCount: 2, redOpen: 2 }, topRed: red }),
    );
    expect(banner).toMatchObject({
      id: 'danger',
      variant: 'danger',
      title: alertsCopy.banner.title(2),
      message: alertsCopy.banner.reported('0x5290…9EE7'),
      action: 'open-alerts',
    });
    expect(
      bannersFor(input({ state: { ...state, redOpen: 1 }, topRed: red, surface: 'alerts' })),
    ).toEqual([]);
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

  it('warns that alerts may be late with how long ago the watcher reported', () => {
    const late: AlertsState = { ...state, watcher: { status: 'late', lagMs: 5 * 60_000 } };
    expect(bannersFor(input({ state: late }))[0]).toMatchObject({
      id: 'late',
      variant: 'warning',
      title: alertsCopy.watcher.lateTitle,
      message: alertsCopy.watcher.lateBody('5 min'),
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

  it('orders danger first and keeps the rest in a stable order', () => {
    const many = bannersFor(
      input({
        state: {
          ...state,
          redOpen: 1,
          openCount: 1,
          gap: true,
          watcher: { status: 'late', lagMs: 3 * 60_000 },
        },
        topRed: red,
        permission: 'ask',
      }),
    );
    expect(many.map((banner) => banner.id)).toEqual(['danger', 'late', 'gap', 'permission']);
  });
});
