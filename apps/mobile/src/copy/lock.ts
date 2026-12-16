/**
 * The splash, lock and device-state screens. The password field, its rules and its meter are
 * native and read their own words from native.json; only what the screen around them says is here.
 */
export type BiometricKind = 'face-id' | 'touch-id' | 'fingerprint' | 'face' | 'generic';

export const lockCopy = {
  wordmark: 'Vigil',
  title: 'Welcome back',
  prompt: 'Enter your password',
  unlockedAnnouncement: 'Unlocked',
  checking: 'Checking your password...',
  checkingStuck: 'Checking is taking longer than usual.',
  tryAgain: 'Try again',
  wrong: "That password isn't right.",
  failed: "Couldn't check that. Try again.",
  triesLeft: (count: number) => `${String(count)} tries left before a short wait.`,
  lockedOutTitle: 'Too many tries',
  lockedOut: (time: string) => `Try again in ${time}.`,
  reauth:
    'Vigil asks for your password every 3 days, after your phone restarts, and before sensitive actions.',
  connectionNotice: 'Opening a connection request after you unlock.',
  deviceNotice: 'This phone may be modified.',
  deviceDetails: 'Details',
  forgot: 'Forgot password?',
  biometric: (kind: BiometricKind) =>
    ({
      'face-id': 'Use Face ID',
      'touch-id': 'Use Touch ID',
      fingerprint: 'Use fingerprint',
      face: 'Use face unlock',
      generic: 'Use biometrics',
    })[kind],
  guardianLabel: "Vigil's guardian",
  changed: {
    title: 'Biometrics changed',
    body: "For your safety, biometric unlock is off until you confirm it's you. Use your password, then turn it back on in Settings.",
    action: 'Use password',
    afterUnlock: 'Biometric unlock is off. Turn it on in Settings.',
  },
  forgotSheet: {
    title: 'Forgot your password?',
    body: "Vigil can't reset your password, and nobody else can. You can erase Vigil on this phone and restore your wallet from your recovery phrase or backup file.",
    bannerTitle: 'Do you have your recovery phrase or backup file?',
    bannerBody: 'Without one, erasing means this wallet is lost for good.',
    checkbox: 'I understand I can only restore with my recovery phrase or backup file',
    checkboxRequired: 'Tick the box to continue.',
    hold: 'Hold to erase and restore',
    holdVerb: 'erase',
    back: 'Try my password again',
    erasing: 'Erasing Vigil...',
    erasingStuck: 'Erasing is taking longer than usual. It will finish, even if it takes a while.',
    failed: "Couldn't erase Vigil. Close the app, open it again and try once more.",
  },
  noScreenLock: {
    title: 'Set a screen lock first',
    body: "Vigil keeps your keys behind your phone's lock. Add a PIN, pattern or password in your phone settings, then come back.",
    openSettings: 'Open settings',
    recheck: "I've set one",
    stillNone: 'Still no screen lock on this phone.',
  },
  unavailable: {
    title: "Vigil can't protect your keys on this phone",
    body: "Secure key storage isn't available. Restart your phone and try again. If it keeps happening, restore your wallet on another phone from your recovery phrase.",
    retry: 'Try again',
    learn: 'Learn how to restore',
    learnBody:
      'On another phone, install Vigil, choose I already have a wallet, then enter your recovery phrase or open your backup file.',
  },
  unreadable: {
    title: "Couldn't open your wallet data",
    body: "Your keys are safe, but Vigil couldn't read its saved data. Close and reopen the app, or try again.",
    retry: 'Try again',
    restore: 'Restore from backup',
    opening: 'Opening your wallet data...',
    openingStuck: 'Opening is taking longer than usual.',
  },
  deviceWarning: {
    compromisedTitle: 'This phone may be modified',
    compromisedBody:
      'Vigil found signs that this phone is rooted or jailbroken. Other apps on it could read your screen or tap for you. You can keep using Vigil, but keep only small amounts here and move the rest to a phone you trust.',
    tamperedTitle: 'This copy of Vigil may have been changed',
    tamperedBody:
      "It doesn't match the version we published. Don't enter your password or recovery phrase here. Delete it and install Vigil again from the official page.",
    findingsTitle: 'What Vigil found',
    findings: {
      su_binary: 'A tool that gives apps full control of the phone',
      test_keys: 'This phone runs a build that was not signed for sale',
      magisk: 'A tool that hides changes to the phone',
      writable_system: "The phone's protected files can be changed",
      jailbreak_files: 'Files that come with a jailbreak',
      jailbreak_schemes: 'Apps that come with a jailbreak',
      sandbox_write: 'An app can write outside its own space',
      injected_libraries: 'Code added into running apps',
    },
    tips: [
      'Keep only small amounts on this phone and move the rest to a phone you trust.',
      "Install apps only from your phone's official store.",
      'Check every detail before you sign anything.',
    ],
    tamperedFinding: "This copy doesn't match the published version",
    understand: 'I understand',
    howToStaySafe: 'How to stay safe',
    banner: {
      title: 'Modified phone',
      message: 'Keep only small amounts on this phone.',
      action: 'Details',
    },
    unknown: {
      title: "Couldn't check this phone",
      body: "Vigil couldn't check whether this phone has been modified. This is only a heads-up.",
    },
  },
} as const;
