export const recoveryCopy = {
  title: 'Check what happened while you were away',
  skip: 'Skip',
  next: 'Next',
  done: 'Done',
  retry: 'Retry',
  notChecked: 'Not checked',
  notCheckedBody: "Retry when you're online.",
  step: (index: number, total: number) => `Step ${String(index)} of ${String(total)}`,
  vault: {
    title: 'Your vault',
    checking: 'Checking…',
    found: 'Vault found',
    foundBody: 'It is verified on the chain: this account is an owner and the delay is on.',
    gasNote:
      'Your guardian phone pays the network fee when it stops a withdrawal, so keep a little ETH on it.',
    unconfirmedTitle: 'Vault found, guardian not confirmed',
    unconfirmedBody:
      'Anyone can set up a vault that lists your account as an owner. It protects you only if the guardian below is your own guardian phone. Compare this address with the one your guardian phone shows. If you do not recognise it, do not rely on this vault.',
    guardianLabel: 'Guardian address',
    guardianName: 'Guardian',
    confirmGuardian: 'This is my guardian phone',
    missingTitle: "Couldn't find your vault",
    missingBody: 'Ask your guardian phone for the vault code, or paste the vault address.',
  },
  approvals: {
    title: 'Your approvals',
    clear: 'No risky approvals found',
    some: (count: number) =>
      count === 1 ? '1 approval needs a look' : `${String(count)} approvals need a look`,
    open: 'Review approvals',
  },
  queue: {
    title: 'Withdrawals in the queue',
    empty: 'Nothing is waiting',
    emptyBody: 'No withdrawal is queued for this account.',
    wasntQueuedHere: 'Not queued from this phone',
    question: 'Was this you?',
    cancel: 'Cancel with guardian',
  },
  protections: {
    title: 'Your protections',
    alertsBody: 'Alerts are registered again for this phone.',
    duressTitle: 'Set your duress PIN again',
    duressBody: "Your duress PIN isn't part of your backup.",
    duressNow: 'Set it now',
    duressLater: 'Later',
    advice:
      "If your old phone is in someone else's hands and they know your PIN, they have the same keys. Move what you can to a new wallet.",
  },
} as const;
