/**
 * Setup screens. Where the design kit draws a screen its words are used as drawn; screens the kit
 * leaves out follow the product spec. The password field and the recovery-phrase windows are native
 * and carry their own text (native.json).
 */
export type BiometricsKind = 'face' | 'touch' | 'fingerprint' | 'generic';

export type FailureCode = 'keys' | 'memory' | 'upload' | 'no-file' | 'unreadable';

export const onboardingCopy = {
  progress: (step: number, of: number) => `Step ${String(step)} of ${String(of)}`,
  back: 'Back',
  continue: 'Continue',
  skip: 'Skip',
  notNow: 'Not now',
  keepWaiting: 'Keep waiting',
  cancel: 'Cancel',

  welcomeTitle: "Hi, I'm Vigil.",
  welcomeBody:
    "I check every transaction before you sign it. If something's off, you'll know first.",
  welcomeFootnote: 'Your keys never leave this phone',
  welcomeOffline: "You're offline. You can still create your wallet.",
  guardianTapHint: 'Makes the guardian smile',
  create: 'Create a new wallet',
  haveWallet: 'I already have a wallet',

  sourceTitle: 'Bring your wallet',
  sourceBody:
    "Choose how you'd like to restore your wallet. Guardian words are restored later, inside Vigil, under Vaults.",
  sourcePhrase: 'Recovery phrase',
  sourcePhraseBody: '12 words you wrote down.',
  sourceFile: 'Backup file',
  sourceFileBody: 'A file you saved from Vigil, with its password.',
  sourceChoose: 'Choose one to continue.',

  phraseTitle: 'Enter your wallet recovery phrase',
  phraseBody:
    'These are your wallet words, not guardian words. Type each word, or pick it from the suggestions. Nothing leaves your phone.',
  phraseAction: 'Enter phrase',
  phraseRestore: 'Restore wallet',
  phraseBadWord: "That word isn't in the list. Check the spelling.",
  phraseInvalid:
    "These words don't make a valid phrase. Check the order and spelling, then try again.",
  phraseRestoring: 'Restoring your wallet...',
  phraseRestoringStuck: 'Restoring is taking longer than usual.',

  fileTitle: 'Choose your backup file',
  fileBody: 'Pick the file you saved from Vigil, then enter its password.',
  fileAction: 'Choose file',
  fileReading: 'Reading your backup...',
  fileReadingStuck: 'Reading is taking longer than usual.',
  fileChooseAnother: 'Choose another file',
  fileNotBackup: "That file isn't a Vigil backup. Pick the file you saved from Vigil.",
  filePassword: "That password doesn't open this file. Try again.",
  fileUnreadable: "Couldn't read the file. Pick it again.",

  makingTitle: 'Making your keys',
  makingBody: 'Right here on this phone.',
  restoringTitle: 'Restoring your wallet',
  makingDone: 'Done',
  sealedIos: 'Sealed in the Secure Enclave.',
  sealedAndroid: 'Sealed in the Android Keystore.',
  makingStep: 'Step 1 of 4',
  makingLonger: 'This is taking longer than usual',
  makingAnnounce: 'Making your keys',

  passwordTitle: 'Create a password',
  passwordBody: "You'll use it to open Vigil. Vigil can't reset it, so keep it somewhere safe.",
  passwordRepeatTitle: 'Repeat your password',
  passwordRepeatBody: 'Type the same password again.',
  passwordRefused: 'Choose a different password.',
  passwordMismatch: "Those passwords don't match.",
  passwordFailed: "Couldn't save your password. Try again.",
  passwordSecuring: 'Securing your wallet...',
  passwordSecuringStuck: 'Securing is taking longer than usual.',
  passwordPasteOff: 'Paste is turned off for passwords. Type it in.',

  biometricsTitle: (kind: BiometricsKind, ios: boolean) =>
    `Unlock with ${{ face: ios ? 'Face ID' : 'your face', touch: 'Touch ID', fingerprint: 'fingerprint', generic: 'biometrics' }[kind]}`,
  biometricsBody: (ios: boolean) =>
    `Faster than typing your password. The key stays locked in this phone's ${ios ? 'Secure Enclave' : 'Keystore'}.`,
  biometricsOn: 'Turn on',
  biometricsDone: 'Turned on',
  biometricsDenied: (kind: BiometricsKind, ios: boolean) =>
    `${{ face: ios ? 'Face ID is' : 'Face unlock is', touch: 'Touch ID is', fingerprint: 'Fingerprint unlock is', generic: 'Biometric unlock is' }[kind]} off for Vigil. You can turn it on in Settings later. Your password always works.`,
  biometricsFailed: "Couldn't turn this on. You can try again in Settings.",

  backupTitle: 'Back up your wallet',
  backupBody:
    'If you lose this phone, a backup is the only way to get your wallet back. These 12 words are that backup. Never share them.',
  backupPhrase: 'Write down 12 words',
  backupPhraseBody: 'On paper, kept offline. Screenshots are blocked.',
  backupFile: 'Save a backup file',
  backupFileBody: 'Locked with a password only you know. Save it somewhere you control.',
  backupFileBodyNoWords: 'The file holds your wallet words only. Guardian words are kept on paper.',
  recommended: 'Recommended',
  later: 'Do it later',
  laterTitle: 'Leave this?',
  laterBody: "Without a backup, a lost phone means lost funds. You'll see a reminder on Home.",
  laterStay: 'Stay',
  laterLeave: 'Leave',
  backupError: "Couldn't start the backup. Try again.",

  phraseWriteTitle: 'Write down these 12 words',
  phraseWriteBody:
    'Keep them in order, somewhere safe and offline. Anyone with them can take your funds.',
  phraseShowing: 'Opening your words...',
  phraseNotChecked: "Your words weren't checked yet. Try again, or do it later.",
  phraseConfirmed: 'Backup confirmed.',
  phraseOpen: 'Show my words',

  filePasswordTitle: 'Make a backup password',
  filePasswordBody: "You'll need this password to open the file. Vigil can't recover it.",
  fileSave: 'Save backup file',
  fileSaving: 'Saving your backup...',
  fileSavingStuck: 'Saving is taking longer than usual.',
  fileSaved: 'Backup file saved.',
  fileFailed: "Couldn't save the file. Choose another place and try again.",

  doneTitle: "You're protected",
  doneBody: 'From now on I check every signature before it leaves this phone.',
  doneBackupLater: "Back up soon: you'll see a reminder on Home.",
  doneNetwork: 'Your wallet is ready on Sepolia, a test network.',
  openWallet: 'Open wallet',

  failed: {
    keys: {
      title: "Couldn't make your keys",
      body: "Your phone couldn't finish this. Try again.",
      action: 'Try again',
    },
    memory: {
      title: 'Not enough memory',
      body: 'Close some apps, then try again.',
      action: 'Try again',
    },
    upload: {
      title: "Couldn't register for alerts",
      body: 'Your wallet is ready. Alerts will start when Vigil can reach the alert service.',
      action: 'Continue',
    },
    'no-file': {
      title: 'No file chosen',
      body: 'Pick your backup file to continue.',
      action: 'Choose file',
    },
    unreadable: {
      title: "Couldn't read that file",
      body: 'Pick the file you saved from Vigil.',
      action: 'Choose again',
    },
  },
  failedOffline: "You're offline. Connect and try again.",

  leave: {
    title: 'Leave this?',
    body: (lost: string) => `${lost}. You can start again later.`,
    backupLost: "Your backup isn't finished",
    stay: 'Stay',
    leave: 'Leave',
    stopTitle: 'Stop setting up?',
    stopBody: 'Nothing has been created yet.',
    stop: 'Stop',
  },
} as const;
