import { Platform } from 'react-native';

import type { BiometricSensor } from '../../modules/signer';
import { biometricKind } from './biometricKind';

const reading = (sensor: BiometricSensor) => ({ biometricKind: () => sensor });

describe('biometricKind', () => {
  afterEach(() => {
    Platform.OS = 'ios';
  });

  it.each([
    ['ios', 'face', 'face-id'],
    ['ios', 'fingerprint', 'touch-id'],
    ['android', 'face', 'face'],
    ['android', 'fingerprint', 'fingerprint'],
  ] as const)('names the %s %s sensor %s', (os, sensor, expected) => {
    Platform.OS = os;
    expect(biometricKind(reading(sensor))).toBe(expected);
  });

  it('falls back to the plain word when the phone has no sensor or the signer cannot say', () => {
    expect(biometricKind(reading('none'))).toBe('generic');
    expect(
      biometricKind({
        biometricKind: () => {
          throw new Error('no signer');
        },
      }),
    ).toBe('generic');
  });
});
