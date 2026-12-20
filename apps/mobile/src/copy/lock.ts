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
  wrong: 'Wrong password',
  failed: "Couldn't check that. Try again.",
  triesLeft: (count: number) => `${String(count)} ${count === 1 ? 'try' : 'tries'} before a pause`,
  lockedOut: (time: string) => `Too many tries · wait ${time}`,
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
  changedNote: (kind: BiometricKind) =>
    ({
      'face-id': 'Face ID changed on this phone. Use your password, then turn Face ID on again.',
      'touch-id': 'Touch ID changed on this phone. Use your password, then turn Touch ID on again.',
      fingerprint:
        'Fingerprints changed on this phone. Use your password, then turn fingerprint unlock on again.',
      face: 'Face unlock changed on this phone. Use your password, then turn face unlock on again.',
      generic:
        'Biometrics changed on this phone. Use your password, then turn biometric unlock on again.',
    })[kind],
  again: {
    title: (kind: BiometricKind) =>
      ({
        'face-id': 'Turn Face ID on again?',
        'touch-id': 'Turn Touch ID on again?',
        fingerprint: 'Turn fingerprint unlock on again?',
        face: 'Turn face unlock on again?',
        generic: 'Turn biometric unlock on again?',
      })[kind],
    body: (kind: BiometricKind) =>
      `It uses the ${{ 'face-id': 'faces', 'touch-id': 'fingerprints', fingerprint: 'fingerprints', face: 'faces', generic: 'biometrics' }[kind]} saved on this phone right now.`,
    // Whoever knows the passcode can enrol their own face or finger, so turning the sensor on again
    // must not look like the safe default.
    warning: (kind: BiometricKind) => {
      const words: Record<BiometricKind, { what: string; added: string }> = {
        'face-id': { what: 'Face ID', added: 'a face' },
        'touch-id': { what: 'Touch ID', added: 'a fingerprint' },
        fingerprint: { what: 'your fingerprints', added: 'a fingerprint' },
        face: { what: 'face unlock', added: 'a face' },
        generic: { what: 'your biometrics', added: 'a face or fingerprint' },
      };
      const { what, added } = words[kind];
      return `Only turn it on if you changed ${what} yourself. If you didn't, someone who knows your phone's passcode may have added ${added}. Leave it off and check your phone's settings.`;
    },
    notNow: 'Not now',
    turnOn: 'Turn on',
    turnedOn: 'Turned on',
  },
  forgotSheet: {
    title: 'Forgot your password?',
    body: 'Nobody can reset it, including us. You can erase Vigil from this phone and restore it with your backup file or your 12 words.',
    keepTryingNote:
      "If you have neither, keep trying. After a few misses there's a short wait, but Vigil never erases on its own.",
    keepTrying: 'Keep trying',
    erase: 'Erase and restore',
    dialogTitle: 'Erase Vigil from this phone?',
    dialogBody:
      'Only your 12 words or your backup file can bring it back. Without them, the money in it is lost.',
    dialogConfirm: 'Erase',
    dialogCancel: 'Cancel',
    failed: "Couldn't erase Vigil. Close the app, open it again and try once more.",
    refused:
      "Vigil can only erase from here when this phone has a screen lock. Set one, or clear Vigil's data in the phone's settings.",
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
