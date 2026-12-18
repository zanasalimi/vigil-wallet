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
    body: (ios: boolean) =>
      `Vigil keeps your keys in this phone's secure chip, which only works when the phone has a ${ios ? 'passcode' : 'PIN, pattern or password'}.`,
    openSettings: 'Open Settings',
    recheck: {
      idle: "I've set one",
      busy: 'Checking',
      done: 'Screen lock found',
      error: 'Still no screen lock',
    },
  },
  unavailable: {
    title: "This phone can't keep keys safe",
    body: "Its secure storage isn't working, so Vigil can't create or open a wallet here.",
    steps: [
      { title: 'Restart the phone', hint: 'Then open Vigil again' },
      { title: 'Still stuck?', hint: 'Restore your wallet on another phone with your backup' },
    ],
    retry: {
      idle: 'Try again',
      busy: 'Checking',
      done: 'Working again',
      error: 'Still not working',
    },
  },
  unreadable: {
    title: "Vigil can't open your keys",
    body: "They're still on this phone but couldn't be read just now. This sometimes happens right after a system update.",
    retry: {
      idle: 'Try again',
      busy: 'Opening',
      done: 'Opened',
      error: "Still can't read them",
    },
    restore: 'Restore from backup',
  },
  deviceWarning: {
    compromisedTitle: "This phone's protections are off",
    compromisedBody: (ios: boolean) =>
      `${ios ? "It's jailbroken." : "It's rooted."} Other apps could see what Vigil shows or tap for you. Vigil still works, but keep only small amounts on this phone.`,
    whatThisMeans: 'What this means',
    compromisedDetail: (ios: boolean) =>
      `Apps on a ${ios ? 'jailbroken' : 'rooted'} phone can get around the walls that keep them apart. Vigil still checks every transaction and signing still works; it just can't promise that nothing else is watching.`,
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
