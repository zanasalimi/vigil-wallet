import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseDeviceIntegrity, UNKNOWN_INTEGRITY } from '../integrity';

describe('parseDeviceIntegrity', () => {
  it('accepts a clean, verified result', () => {
    expect(parseDeviceIntegrity({ device: 'clean', app: 'verified', signals: [] })).toEqual({
      device: 'clean',
      app: 'verified',
      signals: [],
    });
  });

  it('keeps every known signal and every state the native side can report', () => {
    const result = parseDeviceIntegrity({
      device: 'compromised',
      app: 'tampered',
      signals: ['su_binary', 'test_keys', 'magisk', 'writable_system'],
    });
    expect(result.device).toBe('compromised');
    expect(result.app).toBe('tampered');
    expect(result.signals).toEqual(['su_binary', 'test_keys', 'magisk', 'writable_system']);
    expect(
      parseDeviceIntegrity({ device: 'clean', app: 'unverified_build', signals: [] }).app,
    ).toBe('unverified_build');
    expect(parseDeviceIntegrity({ device: 'clean', app: 'not_checked', signals: [] }).app).toBe(
      'not_checked',
    );
  });

  it('reports unknown, never clean, for anything it cannot read', () => {
    const malformed: unknown[] = [
      null,
      undefined,
      'clean',
      42,
      [],
      {},
      { device: 'clean' },
      { device: 'safe', app: 'verified', signals: [] },
      { device: 'clean', app: 'fine', signals: [] },
      { device: 'clean', app: 'verified', signals: 'none' },
    ];
    for (const raw of malformed) {
      expect(parseDeviceIntegrity(raw)).toEqual(UNKNOWN_INTEGRITY);
    }
  });

  it('drops a signal it does not know instead of passing free text on', () => {
    const result = parseDeviceIntegrity({
      device: 'compromised',
      app: 'verified',
      signals: ['su_binary', '/system/xbin/su'],
    });
    expect(result.signals).toEqual(['su_binary']);
  });

  it('does not let a clean device carry signals', () => {
    expect(parseDeviceIntegrity({ device: 'clean', app: 'verified', signals: ['magisk'] })).toEqual(
      UNKNOWN_INTEGRITY,
    );
  });

  it('does not let an unknown device carry signals', () => {
    expect(
      parseDeviceIntegrity({ device: 'unknown', app: 'verified', signals: ['magisk'] }),
    ).toEqual(UNKNOWN_INTEGRITY);
  });

  it('does not let a compromised device report no reason', () => {
    expect(parseDeviceIntegrity({ device: 'compromised', app: 'verified', signals: [] })).toEqual(
      UNKNOWN_INTEGRITY,
    );
  });

  it('exposes an unknown value that is frozen against edits', () => {
    expect(UNKNOWN_INTEGRITY).toEqual({ device: 'unknown', app: 'unknown', signals: [] });
    expect(Object.isFrozen(UNKNOWN_INTEGRITY)).toBe(true);
  });
});

describe('device probes', () => {
  // The probes may read files, the build tags, the mount table, the dyld list and ask the system
  // about a URL scheme. Starting a process would let a hostile PATH run code inside the wallet.
  const sources: [string, string[]][] = [
    [
      'ios/Hardware/JailbreakProbes.swift',
      ['Process(', 'posix_spawn', 'NSTask', 'system(', 'popen', 'execv'],
    ],
    [
      'android/src/main/java/app/vigil/signer/hardware/DeviceIntegrityCheck.kt',
      ['Runtime.getRuntime', '.exec(', 'ProcessBuilder'],
    ],
  ];
  it.each(sources)('%s never starts a process', (path, forbidden) => {
    const code = readFileSync(join(__dirname, '..', path), 'utf8');
    expect(forbidden.filter((token) => code.includes(token))).toEqual([]);
  });
});
