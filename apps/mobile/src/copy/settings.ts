import { inSentence } from './vaults';
import { backupCopy } from './backup';
import { protectionCopy } from './protection';

/**
 * Words for Settings, backup, networks, advanced security and the guardian words screens.
 * Both wallets read the same file and the same screens, so nothing here can name a persona.
 */
export const settingsCopy = {
  title: 'Settings',
  groups: {
    wallet: 'Wallet',
    security: 'Security',
    protection: 'Protection',
    guardian: 'Guardian',
    connections: 'Connections',
    advanced: 'Advanced',
    about: 'About',
  },
  deviceCheck: {
    title: 'Device check',
    value: { passed: 'Passed', modified: 'Modified', tampered: 'Changed', unknown: 'Unchecked' },
    subtitle: {
      passed: (ios: boolean) =>
        `${ios ? 'Not jailbroken' : 'Not rooted'} \u00b7 checked when Vigil opens`,
      modified: (ios: boolean) =>
        `${ios ? 'Signs of a jailbreak' : 'Signs of root access'} \u00b7 found when Vigil opened`,
      tampered: 'This copy of Vigil may have been changed',
      unknown: "Couldn't check this phone",
    },
  },
  backupRow: 'Backup',
  backupSubtitle: 'Wallet words and backup file',
  // The partial words are the Backup page's own title, so the row and the page say the same thing.
  backupValue: { done: 'Backed up', missing: 'Not backed up', partial: backupCopy.hero.partial },
  autoLockRow: 'Auto-lock',
  changePasswordRow: 'Password',
  changePasswordSubtitle: 'Change the password that opens Vigil',
  biometricsRow: { ios: 'Face ID', android: 'Fingerprint' },
  biometricsSubtitle: 'The everyday way to unlock',
  biometricsNone: {
    ios: 'Set up Face ID in your iPhone settings first.',
    android: 'Set up fingerprint or face unlock in your phone settings first.',
  },
  biometricsChangedNote: "Turned off because your phone's biometrics changed.",
  protectionRow: 'Status',
  protectionSubtitle: {
    safe: 'Every transaction is checked before you sign',
    limited: protectionCopy.serverState.unreachable,
    checks: protectionCopy.serverState.unreliable,
    watcher: 'Alerts may be late. Checks before signing still work.',
    other: "Vigil can't confirm everything right now. Open for the reason.",
  },
  protection: { safe: 'Protected', limited: 'Limited' },
  connectedApps: 'Connected apps',
  networksRow: 'Networks',
  networksSubtitle: (mode: string, count: number) => `${mode} · ${String(count)} networks`,
  backendRow: 'Vigil server',
  backendSubtitle: 'Simulations and risk checks',
  sourceRow: 'Source code',
  sourceValue: 'GitHub',
  sourceUrl: 'https://github.com/zanasalimi/vigil-wallet',
  guardianRow: 'Guardian key',
  guardianSubtitle: (names: readonly string[]) =>
    names.length === 1
      ? `Guards ${names[0] ?? ''}'s vault \u00b7 words on paper`
      : names.length === 2
        ? `Guards ${names[0] ?? ''}'s and ${names[1] ?? ''}'s vaults \u00b7 words on paper`
        : `Guards ${String(names.length)} vaults \u00b7 words on paper`,
  backendStatus: {
    checking: 'Checking...',
    reachable: 'Working',
    // The server answers but cannot do its job: it simulates nothing or its answers do not verify.
    limited: 'Limited',
    unreachable: 'Not answering',
    offline: 'Offline',
  },
  advancedSecurityRow: 'Advanced security',
  advancedSecuritySubtitle: 'More password and wallet options',
  version: 'Version',
  versionUnknown: 'Unknown',
  erase: 'Erase this wallet',
  copyAddress: 'Copy address',
  copied: 'Address copied',
} as const;

export const autoLockCopy = {
  title: 'Lock Vigil after',
  helper: (ios: boolean) =>
    `Vigil locks when you leave the app for this long. Camera, ${ios ? 'Face ID' : 'fingerprint'} and file pickers don't count.`,
  choices: {
    immediately: 'Immediately',
    '1m': '1 minute',
    '5m': '5 minutes',
    '15m': '15 minutes',
  },
  recommended: 'Recommended',
} as const;

export const changePasswordCopy = {
  title: 'Change password',
  body: 'Type the one you use now, then the new one.',
  failed: "Couldn't change your password. Try again.",
  saved: 'Password changed',
} as const;

export const advancedSecurityCopy = {
  title: 'Advanced security',
  secondPassword: 'Second password',
  secondPasswordSubtitle: 'Open a different wallet with another password',
  secondWallet: 'Second wallet',
  secondWalletSubtitle: 'Details for your second wallet',
  footnote: 'Screenshots are off here to protect your keys.',
} as const;

export const secondPasswordCopy = {
  title: 'Second password',
  intro: {
    title: 'A second password',
    body: 'Type it on the lock screen and Vigil opens a separate wallet, with its own money and history.',
    points: [
      { icon: 'wallet', text: 'It works like any other wallet' },
      { icon: 'eyeOff', text: 'Nothing on this phone shows which password opened it' },
      { icon: 'refresh', text: 'Set it again here any time to change it' },
    ],
    start: 'Set a second password',
  },
  create: {
    body: "Pick one you'll remember. It has to be different from the password you use now.",
  },
  ready: {
    title: 'Second password is set',
    body: "This is the separate wallet's address. Send a little to it so it looks used.",
    done: 'Done',
  },
  warning:
    "Setting or removing a second password erases the other wallet's data on this phone. You can get it back only with its own recovery phrase or backup file.",
  remove: 'Remove second password',
  removeTitle: 'Remove second password?',
  cancel: 'Cancel',
  removeVerb: 'remove',
  wrong: "That password isn't right.",
  different: 'Choose a different password.',
  working: 'Securing your wallet...',
  stuck: 'This is taking longer than usual.',
  keepWaiting: 'Keep waiting',
  removed: 'Second password removed',
  failed: "Couldn't finish. Try again.",
  mismatch: "Those passwords don't match.",
} as const;

export const secondWalletCopy = {
  title: 'Second wallet',
  body: 'This is the address of your second wallet. Vigil never shows its balance here.',
  note: 'Same address on every network',
  copy: 'Copy address',
  copied: 'Address copied',
  unavailable: "Can't show this address",
  unavailableBody: 'Try again in a moment.',
  retry: 'Try again',
} as const;

export const networksCopy = {
  title: 'Networks',
  mode: 'Network mode',
  real: 'Real money',
  test: 'Test mode',
  realNote: 'Networks where your tokens have real value.',
  testNote:
    "Test networks use free test money with no real value. Vaults run here while they're audited.",
  switchTitle: 'Switch to real money?',
  switchBody: 'Transactions on Ethereum use real funds. Check every amount.',
  switchConfirm: 'Use real money',
  switchCancel: 'Cancel',
  backOnTest: 'Back in test mode',
  builtIn: "Vigil's servers",
  keepOne: 'Keep at least one network on.',
  testBadge: 'Test',
  signedChecks: 'Signed response checks',
  hiddenFromHome: 'Hidden from Home',
  ownRpc: (host: string) => `Your RPC \u00b7 ${host}`,
  detail: {
    showOnHome: 'Show on Home',
    showOnHomeHint: 'Hide it to keep Home tidy',
    readsTitle: 'Where Vigil reads balances',
    vigil: { title: "Vigil's servers", hint: 'Rotates between providers, no account needed' },
    own: { title: 'My own RPC', hint: 'For people who run their own node' },
    field: 'RPC address',
    test: 'Test connection',
    testing: 'Asking the RPC...',
    idle: "Vigil checks it's the right network before using it",
    works: (block: string, ms: number) => `Works \u00b7 block ${block} \u00b7 ${String(ms)} ms`,
    wrong: (served: string | null, network: string) =>
      `That RPC is for ${served ?? 'another network'}, not ${network}`,
    down: "Couldn't reach it. Check the address.",
    errors: {
      invalid: "That address isn't a valid RPC URL.",
      insecure: 'Use an address that starts with https.',
      credentials: 'Leave the user name and password out of the address.',
    },
    offline: "You're offline. Connect to test an address.",
    technical: 'Technical details',
    chainId: 'Chain ID',
    currency: 'Currency',
    explorer: 'Explorer',
    saved: 'Using your RPC',
    resetDone: "Using Vigil's servers",
    missing: 'That network is not available.',
  },
  serverTitle: 'Vigil server',
  serverRow: 'Simulations and risk checks',
  serverHint: 'Its answers are signed and checked on this phone',
  serverWorking: 'Working',
  serverLimited: 'Limited',
  serverDown: 'Not answering',
  serverChecking: 'Checking...',
  serverOffline: 'Offline',
  limitedTitle: 'Limited protection',
  limitedChecksBody: protectionCopy.serverState.unreliable,
  limitedBody: protectionCopy.serverState.unreachable,
} as const;

export const forgetCopy = {
  guardian: {
    title: (name: string) => `Stop guarding ${inSentence(name)}'s vault?`,
    body: (name: string) =>
      `You won't get alerts for it, and you can't stop their withdrawals. ${name}'s funds stay safe in their vault. They can pair a new guardian.`,
    confirm: 'Stop guarding',
    cancel: 'Cancel',
    fees: 'Any fee money left on this guardian account can be returned to your wallet.',
    returnFees: 'Return leftover fees',
    working: 'Stopping...',
  },
  owner: {
    title: 'Remove your guardian?',
    body: "Without a guardian, nobody can stop a withdrawal you didn't make. Replace them instead if you can.",
    confirm: 'Remove',
    cancel: 'Cancel',
  },
  keepWaiting: 'Keep waiting',
  stuck: 'This is taking longer than usual.',
  offline: "You're offline. Connect to the internet and try again.",
} as const;

export const guardianWordsCopy = {
  explainer:
    "Your wallet words open your money. Your guardian words only let this phone keep guarding vaults. They're separate on purpose: if one set is ever lost or seen by someone else, the other stays safe.",
  vigilNever: 'Vigil never asks for either set of words anywhere except these screens.',
  gate: {
    title: 'Back up your guardian words first',
    body: "Guarding someone's vault uses a separate key. Write down its own set of words so you can keep guarding on a new phone. The person you guard relies on this backup, and they can't see whether you made one.",
    walletCardTitle: 'Wallet words',
    walletCardBody: 'Opens your money',
    guardianCardTitle: 'Guardian words',
    guardianCardBody: 'Lets this phone guard vaults',
    list: 'Two sets of words',
    primary: 'Back up guardian words',
    cancel: 'Cancel',
    cancelled: 'You can join any time after backing up.',
  },
  show: {
    title: 'Guardian words',
    body: "These 12 words bring back your guardian key on a new phone. They can't move money, but with them someone could stop withdrawals from the vaults you guard.",
    note: 'Keep them on paper, on a different sheet from your wallet words. They are never saved in the backup file.',
    working: 'Opening your guardian words...',
    failed: "Couldn't open your guardian words. Try again.",
    keepWaiting: 'Keep waiting',
    tryAgain: 'Try again',
    unavailable: "Can't open your guardian words here",
    unavailableBody: 'Try again in a moment.',
    continue: "I've written them down",
  },
  check: {
    title: 'Check your guardian words',
    body: 'Enter three of your words to check your backup.',
  },
  restore: {
    title: 'Enter your guardian words',
    body: "Use the guardian recovery words you wrote down, not your wallet words. They're a different set.",
    question: 'Which words are you entering?',
    guardian: 'Guardian words',
    wallet: 'Wallet words',
    help: 'Which words do I need?',
    helpTitle: 'Which words do I need?',
    continue: 'Continue',
    working: 'Restoring your guardian key...',
    keepWaiting: 'Keep waiting',
    cancel: 'Cancel',
    done: 'Guardian key restored. Now scan the vault code to guard it again.',
    wrongSet:
      "These guardian words don't match this vault. Check you used the guardian words, not your wallet words.",
    invalidSet: "These words don't make a valid set. Check the order and spelling, then try again.",
    already:
      "This phone already uses its guardian words in a pairing, so they can't be replaced here. The only way to start with other words is to erase Vigil, which removes everything on this phone, including the vaults it guards and any imported keys. Save your current guardian words and back up first.",
    failed: "Couldn't restore your guardian key. Try again.",
    offlineNote: 'Matching vaults needs a connection in the next step.',
  },
} as const;
