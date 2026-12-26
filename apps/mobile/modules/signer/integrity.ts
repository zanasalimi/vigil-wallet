// The result of the device and installed-app checks. Native code decides; this file only
// refuses to believe anything it cannot read, so a broken answer is "unknown" and never "clean".

export type DeviceState = 'clean' | 'compromised' | 'unknown';
export type AppState = 'verified' | 'unverified_build' | 'tampered' | 'not_checked' | 'unknown';
export type IntegritySignal =
  | 'su_binary'
  | 'test_keys'
  | 'magisk'
  | 'writable_system'
  | 'jailbreak_files'
  | 'jailbreak_schemes'
  | 'sandbox_write'
  | 'injected_libraries';

export interface DeviceIntegrity {
  device: DeviceState;
  app: AppState;
  /** Which kinds of evidence were found, never where. Empty unless the device is compromised. */
  signals: IntegritySignal[];
}

const DEVICE_STATES: readonly string[] = ['clean', 'compromised', 'unknown'];
const APP_STATES: readonly string[] = [
  'verified',
  'unverified_build',
  'tampered',
  'not_checked',
  'unknown',
];
const SIGNALS: readonly string[] = [
  'su_binary',
  'test_keys',
  'magisk',
  'writable_system',
  'jailbreak_files',
  'jailbreak_schemes',
  'sandbox_write',
  'injected_libraries',
];

export const UNKNOWN_INTEGRITY: DeviceIntegrity = Object.freeze({
  device: 'unknown',
  app: 'unknown',
  signals: [],
});

function isDeviceState(value: unknown): value is DeviceState {
  return typeof value === 'string' && DEVICE_STATES.includes(value);
}

function isAppState(value: unknown): value is AppState {
  return typeof value === 'string' && APP_STATES.includes(value);
}

function isSignal(value: unknown): value is IntegritySignal {
  return typeof value === 'string' && SIGNALS.includes(value);
}

export function parseDeviceIntegrity(raw: unknown): DeviceIntegrity {
  if (typeof raw !== 'object' || raw === null) return UNKNOWN_INTEGRITY;
  const { device, app, signals } = raw as Record<string, unknown>;
  if (!isDeviceState(device) || !isAppState(app) || !Array.isArray(signals)) {
    return UNKNOWN_INTEGRITY;
  }
  const known = signals.filter(isSignal);
  // Evidence and verdict must agree: a verdict without a reason, or a reason on a clean or unknown device,
  // means the native answer is not one this app produced.
  if (device !== 'compromised' && known.length > 0) return UNKNOWN_INTEGRITY;
  if (device === 'compromised' && known.length === 0) return UNKNOWN_INTEGRITY;
  return { device, app, signals: known };
}
