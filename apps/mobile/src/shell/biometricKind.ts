import { Platform } from 'react-native';

import type { Vault } from '../vault/vault';
import type { BiometricKind } from '../copy/lock';

/**
 * The words for the biometric button. The signer says whether the phone's sensor is a face or a
 * fingerprint; iOS has its own names for them, Android the plain ones.
 */
export function biometricKind(vault: Pick<Vault, 'biometricKind'>): BiometricKind {
  let sensor: ReturnType<Vault['biometricKind']>;
  try {
    sensor = vault.biometricKind();
  } catch {
    return 'generic';
  }
  if (sensor === 'none') return 'generic';
  if (Platform.OS === 'ios') return sensor === 'face' ? 'face-id' : 'touch-id';
  return sensor;
}
