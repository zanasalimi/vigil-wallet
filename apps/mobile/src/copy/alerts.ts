// The alert center, the hack alert and the notification prompts, keyed by the ids of the
// product spec. Names and amounts come from the caller: the feed never supplies text.

import type { AlertKind } from '../alerts/types';

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

export const alertsCopy = {
  title: 'Alerts',
  entry: (open: number) => (open === 0 ? 'Alerts' : `Alerts, ${String(open)} need you`),
  pill: {
    watching: (count: number) =>
      `Watching ${String(count)} ${plural(count, 'approval', 'approvals')}`,
    needsYou: (count: number) => (count === 1 ? '1 needs you' : `${String(count)} need you`),
    // Said in full so a screen reader hears what the short pill means.
    needsYouSpoken: (count: number) =>
      count === 1 ? '1 alert needs you' : `${String(count)} alerts need you`,
    clear: 'All clear',
  },
  tabs: { label: 'Alert filter', all: 'All', security: 'Security', activity: 'Activity' },
  settingsLabel: 'Alert settings',
  watching: (names: string, checked: string | null) =>
    checked === null ? `Watching ${names}` : `Watching ${names} · checked ${checked}`,
  red: {
    burstTitle: (name: string) => `${name} was hacked`,
    listTitle: (name: string) => `${name} was hacked`,
    body: (amount: string, symbol: string) =>
      `It can move your ${amount} ${symbol}. Tap to see what to do.`,
    bodyUnknown: 'It can move your tokens. Tap to see what to do.',
    // On the list the card carries the Revoke button, so it says what that button does.
    bodyRevoke: (amount: string, symbol: string) =>
      `It can move your ${amount} ${symbol}. Revoke its approval now.`,
    bodyRevokeUnknown: 'It can move your tokens. Revoke its approval now.',
  },
  caution: {
    upgradedTitle: (name: string) => `${name} changed its code`,
    upgradedBody:
      "Its owner swapped the contract's code. That can be normal, but it can also make a safe app unsafe. Keep it or revoke it.",
    ownerTitle: (name: string) => `${name} has a new owner`,
    ownerBody: 'Whoever owns it can change how it works. Check that you still trust it.',
    tokenTitle: (token: string) => `${token} changed its code`,
    tokenBody:
      'The token you hold now runs different code. Read the announcement before you send it.',
  },
  vault: {
    queuedTitle: 'Vault withdrawal queued',
    queuedBody: 'A withdrawal is waiting to unlock. Not you? Stop it from your guardian phone.',
    // The guardian phone is where a withdrawal is stopped, so it is not sent to another one.
    queuedBodyGuarding:
      'A withdrawal is waiting to unlock. Not expected? Stop it before the wait ends.',
    queuedWhen: (amount: string, hours: number, guarding = false) =>
      `${amount} unlocks in ${hours < 1 ? 'under an hour' : `${String(hours)} ${hours === 1 ? 'hour' : 'hours'}`}. ${guarding ? 'Not expected? Stop it before the wait ends.' : 'Not you? Stop it from your guardian phone.'}`,
    queuedReady: (amount: string, guarding = false) =>
      `${amount} can be released now. ${guarding ? 'Not expected? Stop it before the wait ends.' : 'Not you? Stop it from your guardian phone.'}`,
    place: (vault: string, network: string) => `${vault} on ${network}`,
    configTitle: 'Vault settings changed',
    configBody: "If this wasn't you, don't deposit. Move your funds out.",
    cancelledTitle: 'A queued withdrawal was cancelled',
    cancelledBody: 'Your guardian stopped a withdrawal. Nothing left your vault.',
    cancelGuardian: 'Cancel from guardian',
  },
  watch: {
    inactiveTitle: "Alerts for this vault aren't active",
    inactiveBody:
      "Vigil couldn't register it with the server. Open Vigil online and it tries again.",
    active: 'Alerts for this vault are on',
    renewed: (days: number) =>
      days === 0
        ? 'Alerts for this vault are on · renewed today'
        : days === 1
          ? 'Alerts for this vault are on · renewed yesterday'
          : `Alerts for this vault are on · renewed ${String(days)} days ago`,
  },
  unlimited: {
    title: 'New unlimited approval',
    body: (spender: string, symbol: string) => `${spender} can spend all your ${symbol}.`,
    anyToken: 'tokens',
    limitTo: (amount: string, symbol: string) => `Limit to ${amount} ${symbol}`,
    chooseLimit: 'Choose a limit',
    toastLine: (spender: string, amount: string) => `${spender} · up to ${amount}`,
    limiting: 'Updating',
    failed: {
      title: "Couldn't limit it",
      body: 'Nothing changed and the approval is still open. Try again in a moment.',
    },
    toastCaption: 'Approved',
    toastDone: 'Done',
  },
  detail: {
    title: 'Alert',
    yourWallet: 'Your wallet',
    unnamedApp: 'An app',
    hackedTitle: (name: string) => `${name} was hacked`,
    hackedBody: (name: string, symbol: string, fee: string | null) =>
      `Revoke the approval. ${name} then can't touch your ${symbol}. One tap${fee === null ? '' : `, ${fee}`}.`,
    hackedBodyUnknown: (name: string, fee: string | null) =>
      `Revoke the approval. ${name} then can't touch your tokens. One tap${fee === null ? '' : `, ${fee}`}.`,
    // The count comes from the feed and is used only as a number.
    hackedWhat: (name: string, victims: number | null) =>
      `${name}'s contract was taken over. It's pulling tokens from every wallet that approved it${victims === null ? '' : `: ${String(victims)} so far`}.`,
    unlimitedWhat: (name: string, symbol: string) =>
      `You let ${name} spend all of your ${symbol}, not just what one trade needed. Nothing is wrong yet; it just leaves more open than it has to.`,
    unlimitedDo: (name: string) =>
      `Limit it to what you plan to use, or revoke it if you're done with ${name}.`,
    given: (unlimited: boolean, age: string | null) =>
      [
        unlimited ? 'Unlimited' : null,
        age === null ? null : `given ${age}${age === 'today' ? '' : ' ago'}`,
      ]
        .filter((part) => part !== null)
        .join(' · '),
    spender: (name: string, address: string) => `${name} · ${address}`,
    whatHappened: 'What happened',
    canSpend: 'Can spend it',
    revokeAccess: 'Revoke now',
    whatToDo: 'What to do',
    safeTitle: "You're safe",
    removedBody: (app: string, symbol: string) => `${app} can no longer touch your ${symbol}.`,
    markSeen: 'Mark as seen',
    details: 'Details',
    revoking: 'Revoking...',
    removing: 'Removing access...',
    waitingNetwork: 'Waiting for the network...',
    keepWaiting: 'Keep waiting',
    checkLater: 'Check later in activity',
    removed: 'Access removed',
    viewTransaction: 'View transaction',
    busy: {
      title: (network: string) => `${network} is busy`,
      body: 'Nothing changed and the approval is still open. Try again in a moment.',
    },
    offline: {
      title: "You're offline",
      body: "The approval is still open. Revoke it as soon as you're back.",
    },
    noGas: {
      title: (symbol: string, network: string) => `You need a little ${symbol} on ${network}`,
      body: (account: string, symbol: string, network: string) =>
        `Revoking costs a small network fee. ${account} has no ${symbol} on ${network}.`,
      action: (symbol: string) => `Add ${symbol}`,
    },
    alreadyRemoved: 'Already removed.',
    gone: {
      title: 'That alert is gone',
      body: 'It may have been cleared.',
      back: 'Back to alerts',
    },
    severity: { red: 'Critical', caution: 'Warning' },
    technical: {
      network: 'Network',
      token: 'Token address',
      app: 'App address',
      vault: 'Vault address',
      kind: 'Alert type',
      kinds: {
        contract_hacked: 'Contract hacked',
        contract_upgraded: 'Contract upgraded',
        contract_owner_changed: 'Contract owner changed',
        vault_withdrawal_queued: 'Withdrawal queued',
        vault_config_changed: 'Vault settings changed',
        unlimited_approval: 'Unlimited approval',
      } satisfies Record<AlertKind, string>,
    },
  },
  atRisk: 'At risk',
  atRiskUnknown: "Couldn't confirm the amount. Revoking is still safe.",
  fromWallets: (count: number) => `from ${String(count)} wallets`,
  handle: "I've handled this",
  expected: 'Expected',
  expectedUntil: (date: string) => `Expected until ${date}`,
  undo: 'Undo',
  revokeNow: 'Revoke now',
  revokeOneTap: 'Revoke · one tap',
  revokingOn: (network: string) => `Revoking on ${network}`,
  revokeOf: (k: number, n: number) => `Revoke ${String(k)} of ${String(n)}`,
  revoking: 'Revoking…',
  stillActive: {
    title: 'Still active',
    body: (name: string, symbol: string) =>
      `${name} can still move your ${symbol}. Mark this as handled anyway?`,
    revokeFirst: 'Revoke first',
    markHandled: 'Mark as handled',
  },
  count: (times: number) => `Seen ${String(times)} times`,
  empty: {
    title: 'Nothing risky here',
    body: 'Vigil keeps watching every block.',
  },
  loadError: { message: "Couldn't load alerts. Try again.", retry: 'Try again' },
  slow: { loading: 'Getting your alerts...' },
  seenHeader: 'Seen',
  delayNote: {
    title: 'Alerts can take about 20 seconds',
    message: 'On iPhone, vault and alert news arrives when Vigil checks in, not instantly.',
  },
  notificationsOff: {
    title: 'Notifications are off',
    message: "You'll only see alerts while Vigil is open.",
    action: 'Turn on',
  },
  activityRow: {
    sent: (amount: string) => `Sent ${amount}`,
    received: (amount: string) => `Received ${amount}`,
  },
  newAlert: { message: 'New alert.', view: 'View' },
  revokeFailed: (name: string, symbol: string) =>
    `The revoke didn't go through. ${name} can still move your ${symbol}. Try again.`,
  missed: {
    title: 'You may have missed alerts',
    // The gap can come from a long time away or from the server losing its history, so the body
    // names neither and points at what the person can check.
    body: 'Some older alerts are no longer available. Review your approvals so nothing slips by.',
    action: 'Review approvals',
  },
  settingsTitle: 'Alerts',
  permission: {
    title: 'Alerts are off',
    body: "Vigil can't notify you. It checks for alerts only while the app is open.",
    turnOn: 'Turn on',
    sheetTitle: 'Turn on alert notifications',
    sheetBody:
      "A notification tells you when an app you've approved is attacked, so you can act within a minute. It never shows amounts or addresses on your lock screen.",
    notNow: 'Not now',
    blocked: 'Notifications are blocked for Vigil. Turn them on in Settings.',
    openSettings: 'Open settings',
    hackRow: 'Hack alerts',
    hackSubtitle: 'The moment an approval is at risk',
    activityRow: 'Activity alerts',
  },
  watcher: {
    lateTitle: 'Alerts may be late',
    lateBody: (ago: string) =>
      `Vigil's watcher last reported ${ago} ago. New attacks may not show up yet.`,
    limitedTitle: "Can't reach Vigil's watcher",
    limitedBody: "You'll see alerts again when it answers. Revoking still works.",
    lastSeen: 'Watcher last seen',
    never: 'Not yet',
    current: 'Up to date',
    behind: (ago: string) => `${ago} ago`,
  },
  switchNetwork: (network: string) => `Switch to ${network}`,
  notification: { title: 'Vigil', body: 'Vigil has a new alert' },
} as const;
