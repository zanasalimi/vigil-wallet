import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';

import { protectionBanner } from './banner';
import { ProtectionPill } from './ProtectionPill';
import { createProtectionSource, setProtectionSource, useProtectionStatus } from './source';
import { checkingStatus, type ProtectionLevel, type ProtectionStatus } from './status';

const limited = (...reasons: ProtectionStatus['reasons'][number][]): ProtectionStatus => ({
  level: 'limited',
  reasons: reasons,
  notices: [],
  checkedAtMs: 1,
});
const names = (id: number | null) => (id === 84532 ? 'Base Sepolia' : 'Ethereum');

describe('useProtectionStatus', () => {
  afterEach(() => {
    setProtectionSource(createProtectionSource());
  });

  it('starts as checking, never protected', async () => {
    const { result } = await renderHook(() => useProtectionStatus());
    expect(result.current).toBe(checkingStatus);
  });

  it('follows the source', async () => {
    const source = createProtectionSource();
    setProtectionSource(source);
    const { result } = await renderHook(() => useProtectionStatus());
    const next = limited({ reason: 'alerts_off', chainId: null });
    await act(() => {
      source.set(next);
    });
    expect(result.current).toBe(next);
  });
});

describe('ProtectionPill', () => {
  it.each<[ProtectionLevel, string]>([
    ['checking', 'Checking...'],
    ['protected', 'Protected'],
    ['limited', 'Limited protection'],
    ['offline', 'Offline'],
  ])('%s says %s', async (level, words) => {
    await render(<ProtectionPill level={level} />);
    expect(screen.getByText(words)).toBeOnTheScreen();
  });

  it('opens Settings > Protection when pressed', async () => {
    const onPress = jest.fn();
    await render(<ProtectionPill level="limited" onPress={onPress} />);
    await fireEvent.press(screen.getByTestId('protection-pill'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('protectionBanner', () => {
  const none = (status: ProtectionStatus) => {
    expect(protectionBanner(status, { networkName: names })).toBeNull();
  };

  it('shows nothing while checking, protected or offline', () => {
    none(checkingStatus);
    none({ ...checkingStatus, level: 'protected' });
    none({
      level: 'offline',
      reasons: [{ reason: 'no_network', chainId: null }],
      notices: [],
      checkedAtMs: 1,
    });
  });

  it('uses the first reason only, with its network named', () => {
    const banner = protectionBanner(
      limited(
        { reason: 'simulation_unavailable', chainId: 84532 },
        { reason: 'alerts_off', chainId: null },
      ),
      { networkName: names },
    );
    expect(banner).toMatchObject({
      variant: 'limited-protection',
      title: "Can't check transactions on Base Sepolia",
      actionLabel: 'Try again',
      action: 'retry',
    });
  });

  it.each([
    ['device_modified', 'device', 'details'],
    ['integrity_unchecked', 'limited-protection', 'retry'],
    ['alerts_off', 'permission', 'turn-on'],
    ['push_unregistered', 'limited-protection', 'details'],
    ['backend_unverified', 'limited-protection', 'settings'],
    ['backend_unreachable', 'limited-protection', 'retry'],
    ['vault_watch_failed', 'limited-protection', 'retry'],
    ['chain_unreachable', 'limited-protection', 'retry'],
    ['watcher_behind', 'limited-protection', 'retry'],
  ] as const)('%s is a %s banner with action %s', (reason, variant, action) => {
    const banner = protectionBanner(limited({ reason, chainId: 1 }), {
      networkName: names,
      lagMinutes: 7,
    });
    expect(banner).toMatchObject({ variant, action });
  });

  it('tells a silent server in the kit words: sends to known people still work', () => {
    const banner = protectionBanner(limited({ reason: 'backend_unreachable', chainId: null }), {
      networkName: names,
      lagMinutes: null,
    });
    expect(banner?.message).toBe(
      "Vigil's server isn't answering, so transactions can't be checked before you sign. Sends to people you know still work.",
    );
  });

  it('names every network a reason holds on in one banner', () => {
    const banner = protectionBanner(
      limited(
        { reason: 'watcher_behind', chainId: 1 },
        { reason: 'watcher_behind', chainId: 84532 },
        { reason: 'watcher_behind', chainId: 5 },
      ),
      {
        networkName: (id) => ({ 1: 'Ethereum', 84532: 'Base Sepolia', 5: 'Goerli' })[id ?? 0] ?? '',
      },
    );
    expect(banner).toMatchObject({
      title: 'Alerts may be late',
      message: 'Monitoring for Ethereum, Base Sepolia and Goerli are behind.',
    });
  });

  it('says how far behind the watcher is when the core knows', () => {
    const banner = protectionBanner(limited({ reason: 'watcher_behind', chainId: 1 }), {
      networkName: names,
      lagMinutes: 7,
    });
    expect(banner?.message).toBe('Monitoring for Ethereum is 7 min behind.');
  });
});
