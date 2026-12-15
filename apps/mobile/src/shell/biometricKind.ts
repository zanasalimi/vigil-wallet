import { Platform } from 'react-native';

import type { BiometricKind } from '../copy/lock';

/**
 * The words for the biometric button. The signer reports only whether biometrics are enrolled, so
 * the name follows the platform's usual one until it reports which kind it is.
 */
export function biometricKind(): BiometricKind {
  return Platform.OS === 'ios' ? 'face-id' : 'fingerprint';
}
