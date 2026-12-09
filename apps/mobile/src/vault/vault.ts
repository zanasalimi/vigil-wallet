import type * as signerModule from '../../modules/signer';

/**
 * Everything the app shell and the onboarding screens ask of the native signer. It is the
 * module's own surface, named here so screens depend on the shape and tests can fake it.
 * No PIN, passphrase, word or key crosses it; see the module's surface test.
 */
export type Vault = Pick<
  typeof signerModule,
  | 'capabilities'
  | 'walletExists'
  | 'isUnlocked'
  | 'lockoutRemainingMs'
  | 'generateSeed'
  | 'revealSeed'
  | 'checkSeed'
  | 'pickSeed'
  | 'discardSeed'
  | 'provision'
  | 'setDuress'
  | 'unlock'
  | 'lock'
  | 'biometricsEnrolled'
  | 'enrolBiometrics'
  | 'disableBiometrics'
  | 'changePin'
  | 'showRecoveryPhrase'
  | 'openStore'
  | 'installMode'
  | 'paired'
  | 'setScreenSecure'
  | 'pairBegin'
  | 'pairBeginReplacement'
  | 'pairFrames'
  | 'pairAccept'
  | 'pairCompare'
  | 'pairPlan'
  | 'pairJoin'
  | 'pairRelease'
  | 'pairReleaseRead'
  | 'pairReleaseAnswer'
  | 'pairReleaseAccept'
  | 'pairCancel'
  | 'pairVerified'
  | 'pairReplaced'
  | 'pairRecover'
  | 'pairMove'
  | 'pairAbandon'
  | 'sealStore'
  | 'sealBackup'
  | 'exportBackup'
  | 'restoreBackup'
  | 'erase'
>;
