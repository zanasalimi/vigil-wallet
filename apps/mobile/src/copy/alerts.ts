// The alert center, the hack alert and the notification prompts, keyed by the ids of the
// product spec. Names and amounts come from the caller: the feed never supplies text.

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

export const alertsCopy = {
  title: 'Alerts',
  entry: (open: number) => (open === 0 ? 'Alerts' : `Alerts, ${String(open)} need you`),
  pill: {
    watching: (count: number) =>
      `Watching ${String(count)} ${plural(count, 'approval', 'approvals')}`,
  },
  banner: {
    title: (count: number) =>
      count === 1 ? '1 alert needs you' : `${String(count)} alerts need you`,
    reported: (name: string) => `${name} was reported as hacked`,
    open: 'Open alerts',
  },
  red: {
    burstTitle: (name: string) => `${name} is draining wallets`,
    listTitle: (name: string) => `${name} was reported as hacked`,
    body: (amount: string, symbol: string) =>
      `It can move up to ${amount} ${symbol} of yours. Revoke its approval now.`,
    bodyUnknown: 'It can move tokens of yours. Revoke its approval now.',
  },
  caution: {
    upgradedTitle: (name: string) => `${name} changed its code`,
    upgradedBody:
      "Its owner swapped the contract's code. That can be normal, but it can also make a safe app unsafe. Keep it or revoke it.",
    ownerTitle: (name: string) => `${name} has a new owner`,
    ownerBody: 'Whoever owns it can change how it works. Check that you still trust it.',
    tokenTitle: (token: string) => `${token} changed its code`,
    tokenBody:
      'The token you hold now runs different code. Read the announcement before you send or swap it.',
  },
  vault: {
    queuedTitle: 'Withdrawal queued',
    queuedBody:
      'A withdrawal was queued from your vault. Not you? Cancel it with your guardian phone.',
    configTitle: 'Vault settings changed',
    configBody: "If this wasn't you, don't deposit, and move funds out.",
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
  detail: {
    title: 'Alert',
    unnamedApp: 'An app',
    hackedTitle: (name: string) => `${name} may have been attacked`,
    hackedBody: (symbol: string) => `You let it spend ${symbol}. Revoking stops it right now.`,
    hackedBodyUnknown: 'You let it spend your tokens. Revoking stops it right now.',
    whatHappened: 'What happened',
    canSpend: 'Can spend it',
    revokeAccess: 'Revoke access',
    markSeen: 'Mark as seen',
    details: 'Details',
    revoking: 'Revoking...',
    removing: 'Removing access...',
    waitingNetwork: 'Waiting for the network...',
    keepWaiting: 'Keep waiting',
    checkLater: 'Check later in activity',
    removed: 'Access removed',
    viewTransaction: 'View transaction',
    failed: "Couldn't revoke. Nothing changed. Try again.",
    shortOfFee: (amount: string, symbol: string) =>
      `You need ${amount} more ${symbol} to cover the fee.`,
    offline: 'Connect to the internet to revoke.',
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
      kind: 'Alert type',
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
    title: 'All quiet',
    body: "No alerts. If an app you approved is attacked, you'll see it here first.",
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
  newAlert: { message: 'New alert.', view: 'View' },
  updated: (when: string) => `Updated ${when}`,
  revokeFailed: (name: string, symbol: string) =>
    `The revoke didn't go through. ${name} can still move your ${symbol}. Try again.`,
  missed: {
    title: 'You may have missed alerts',
    body: 'Vigil was closed for more than 90 days, so older alerts are gone. Review your approvals now.',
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
