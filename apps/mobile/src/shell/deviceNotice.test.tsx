import { act, renderHook } from '@testing-library/react-native';

import type { DeviceIntegrity } from '../../modules/signer';
import { fakeVault } from '../../test/fakes/vault';
import { nativeDeviceFacts, signalSetOf, useDeviceGate, type DeviceFacts } from './deviceNotice';
import { deviceNoticeFor, findingsFor } from './DeviceStates';

const clean: DeviceIntegrity = { device: 'clean', app: 'verified', signals: [] };
const rooted: DeviceIntegrity = {
  device: 'compromised',
  app: 'verified',
  signals: ['su_binary', 'magisk'],
};

const vaultReading = (reading: DeviceIntegrity) => ({
  deviceIntegrity: () => Promise.resolve(reading),
});
const rootedVault = vaultReading(rooted);
const cleanVault = vaultReading(clean);

describe('native device facts', () => {
  it('starts empty, keeps the set the signer was given and answers it again', async () => {
    const vault = fakeVault();
    const facts = nativeDeviceFacts(vault);
    await expect(facts.load()).resolves.toBeNull();
    await facts.save(6);
    await expect(facts.load()).resolves.toBe(6);
    expect(vault.deviceFacts).toBe(6);
  });

  it('remembers across a restart, which is a new facts object on the same slot', async () => {
    const vault = fakeVault({ deviceFacts: 3 });
    await expect(nativeDeviceFacts(vault).load()).resolves.toBe(3);
  });

  it('reads an unreadable slot as never seen, so the warning shows again', async () => {
    const facts = nativeDeviceFacts({
      deviceFactsLoad: () => Promise.reject(new Error('sealed record unreadable')),
      deviceFactsSave: () => Promise.resolve(),
    });
    await expect(facts.load()).resolves.toBeNull();
  });
});

describe('device notice', () => {
  it('names a tampered app before a modified phone and says nothing for a clean one', () => {
    expect(deviceNoticeFor({ ...rooted, app: 'tampered' })).toBe('tampered');
    expect(deviceNoticeFor(rooted)).toBe('compromised');
    expect(deviceNoticeFor(clean)).toBeNull();
    expect(deviceNoticeFor({ device: 'unknown', app: 'unknown', signals: [] })).toBeNull();
  });

  it('turns a reading into the same bitmask every time and a different one when the signals change', () => {
    expect(signalSetOf(rooted)).toBe(signalSetOf({ ...rooted, signals: ['magisk', 'su_binary'] }));
    expect(signalSetOf(rooted)).not.toBe(signalSetOf({ ...rooted, signals: ['su_binary'] }));
    expect(signalSetOf(clean)).toBe(0);
  });

  it('lists at most three findings, in words', () => {
    const many = findingsFor('compromised', [
      'su_binary',
      'test_keys',
      'magisk',
      'writable_system',
      'jailbreak_files',
    ]);
    expect(many).toHaveLength(3);
    expect(findingsFor('tampered', [])).toHaveLength(1);
  });

  it('shows the warning once for a set of signals, then only the permanent notice', async () => {
    const facts = nativeDeviceFacts(fakeVault());
    const first = await renderHook(() => useDeviceGate(rootedVault, facts));
    await act(() => Promise.resolve());
    expect(first.result.current.interstitial).toBe(true);
    expect(first.result.current.notice?.kind).toBe('compromised');
    await act(() => {
      first.result.current.dismiss();
    });
    expect(first.result.current.interstitial).toBe(false);
    expect(first.result.current.notice).not.toBeNull();

    const again = await renderHook(() => useDeviceGate(rootedVault, facts));
    await act(() => Promise.resolve());
    expect(again.result.current.interstitial).toBe(false);
    expect(again.result.current.notice).not.toBeNull();
  });

  it('shows it again when the set of signals changes', async () => {
    const facts = nativeDeviceFacts(fakeVault());
    await facts.save(signalSetOf({ ...rooted, signals: ['su_binary'] }));
    const { result } = await renderHook(() => useDeviceGate(rootedVault, facts));
    await act(() => Promise.resolve());
    expect(result.current.interstitial).toBe(true);
  });

  it('shows nothing on a clean phone and still reports it is ready', async () => {
    const facts = nativeDeviceFacts(fakeVault());
    const { result } = await renderHook(() => useDeviceGate(cleanVault, facts));
    await act(() => Promise.resolve());
    expect(result.current.ready).toBe(true);
    expect(result.current.interstitial).toBe(false);
    expect(result.current.notice).toBeNull();
  });

  it('warns again when the saved set cannot be read', async () => {
    const facts: DeviceFacts = {
      load: () => Promise.reject(new Error('unreadable')),
      save: () => Promise.resolve(),
    };
    const { result } = await renderHook(() => useDeviceGate(rootedVault, facts));
    await act(() => Promise.resolve());
    expect(result.current.interstitial).toBe(true);
  });
});
