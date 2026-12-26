import type { AlertBanner } from '../alerts/banners';
import type { ProtectionBanner } from '../protection/banner';
import { composeHomeBanners, sitsAboveTiles, type ComposeInput } from './banners';

const base: ComposeInput = {
  alerts: [],
  protection: null,
  backedUp: true,
  delayNote: false,
  unreachable: [],
  offline: false,
  offlineSince: null,
};

const limitedAlert: AlertBanner = {
  id: 'limited',
  variant: 'limited-protection',
  title: 'Limited protection',
  message: 'x',
};
const permissionAlert: AlertBanner = {
  id: 'permission',
  variant: 'info',
  title: 'Notifications are off',
  message: 'x',
  action: 'turn-on',
  actionLabel: 'Turn on',
};
const protection = (reason: string, variant: ProtectionBanner['variant']): ProtectionBanner => ({
  id: `protection-${reason}-all`,
  variant,
  title: 'Limited protection',
  message: 'x',
  actionLabel: 'Try again',
  action: 'retry',
});

const ids = (input: Partial<ComposeInput>) =>
  composeHomeBanners({ ...base, ...input }).map((banner) => banner.id);

describe('composeHomeBanners', () => {
  it('is empty when nothing needs saying', () => {
    expect(ids({})).toEqual([]);
  });

  it('names a late watcher once, however many sources know about it', () => {
    const late: AlertBanner = {
      id: 'late',
      variant: 'warning',
      title: 'Alerts may be late',
      message: 'x',
    };
    const behind: ProtectionBanner = {
      ...protection('watcher_behind', 'warning'),
      title: 'Alerts may be late',
    };
    expect(ids({ alerts: [late], protection: behind })).toEqual(['protection-watcher_behind-all']);
    expect(ids({ alerts: [late] })).toEqual(['late']);
  });

  it('says to back up until the wallet is backed up, with a way in', () => {
    const [banner] = composeHomeBanners({ ...base, backedUp: false });
    expect(banner).toMatchObject({
      id: 'backup',
      variant: 'backup',
      title: 'Back up your wallet',
      action: { label: 'Back up now', kind: 'back-up' },
    });
    expect(banner?.dismiss).toBeUndefined();
  });

  it('orders banners alerts, backup, delay note, unreachable', () => {
    const ids = composeHomeBanners({
      ...base,
      alerts: [permissionAlert],
      backedUp: false,
      delayNote: true,
      unreachable: ['Sepolia'],
    }).map((banner) => banner.id);
    expect(ids).toEqual(['permission', 'backup', 'delay-note', 'unreachable-Sepolia']);
  });

  it('adds the iPhone delay note only when asked', () => {
    expect(ids({ delayNote: true })).toEqual(['delay-note']);
    const [note] = composeHomeBanners({ ...base, delayNote: true });
    expect(note?.dismiss).toBe('delay-note');
    expect(note?.icon).toBe('bell');
    expect(note?.title).toBe('Alerts can take about 20 seconds');
  });

  it('shows the protection banner instead of the duplicate alert banners', () => {
    expect(
      ids({
        protection: protection('backend_unreachable', 'limited-protection'),
        alerts: [limitedAlert],
      }),
    ).toEqual(['protection-backend_unreachable-all']);
    expect(
      ids({
        protection: protection('alerts_off', 'permission'),
        alerts: [permissionAlert],
      }),
    ).toEqual(['protection-alerts_off-all']);
  });

  it('keeps the notifications banner when protection has another reason', () => {
    expect(
      ids({
        protection: protection('backend_unreachable', 'limited-protection'),
        alerts: [permissionAlert],
      }),
    ).toEqual(['permission', 'protection-backend_unreachable-all']);
  });

  it('turns an unreachable network into a try again banner', () => {
    const [banner] = composeHomeBanners({ ...base, unreachable: ['Sepolia'] });
    expect(banner).toMatchObject({
      id: 'unreachable-Sepolia',
      title: "Can't reach Sepolia",
      message: 'Balances and checks for Sepolia may be out of date.',
      action: { label: 'Try again', kind: 'retry' },
    });
  });

  it('names every unreachable network in one banner, in the words the protection banner uses', () => {
    const banners = composeHomeBanners({ ...base, unreachable: ['Sepolia', 'Base Sepolia'] });
    expect(banners).toHaveLength(1);
    expect(banners[0]).toMatchObject({
      title: "Can't reach Sepolia and Base Sepolia",
      message: 'Balances and checks for Sepolia and Base Sepolia may be out of date.',
    });
  });

  it('does not repeat an unreachable network the protection banner already names', () => {
    expect(
      ids({
        protection: protection('chain_unreachable', 'limited-protection'),
        unreachable: ['Sepolia'],
      }),
    ).toEqual(['protection-chain_unreachable-all']);
  });

  it('offline hides limited protection and unreachable networks and keeps the rest', () => {
    expect(
      ids({
        offline: true,
        alerts: [limitedAlert, permissionAlert],
        protection: protection('backend_unreachable', 'limited-protection'),
        unreachable: ['Sepolia'],
        backedUp: false,
      }),
    ).toEqual(['permission', 'backup', 'offline']);
  });

  it('says how old the balances are when offline, and drops the age before any read', () => {
    const offlineBanner = (offlineSince: string | null) =>
      composeHomeBanners({ ...base, offline: true, offlineSince }).find(
        (spec) => spec.id === 'offline',
      );
    expect(offlineBanner('4 min ago')).toMatchObject({
      variant: 'info',
      icon: 'wifiOff',
      title: "You're offline",
      message: "Balances are from 4 min ago. Sending waits until you're back.",
    });
    expect(offlineBanner(null)?.message).toBe("Sending waits until you're back.");
  });

  it('has no offline notice while online', () => {
    expect(ids({ offline: false })).toEqual([]);
  });

  it('keeps a device banner offline', () => {
    expect(ids({ offline: true, protection: protection('device_modified', 'device') })).toEqual([
      'protection-device_modified-all',
      'offline',
    ]);
  });
});

describe('sitsAboveTiles', () => {
  it('puts the service and connection notices above the tiles', () => {
    expect(sitsAboveTiles({ id: 'x', variant: 'limited-protection' })).toBe(true);
    expect(sitsAboveTiles({ id: 'offline', variant: 'info' })).toBe(true);
    expect(sitsAboveTiles({ id: 'delay-note', variant: 'delay-note' })).toBe(true);
  });

  it('leaves every other notice below the tiles', () => {
    for (const variant of [
      'danger',
      'warning',
      'backup',
      'permission',
      'device',
      'info',
    ] as const) {
      expect(sitsAboveTiles({ id: 'other', variant })).toBe(false);
    }
  });
});
