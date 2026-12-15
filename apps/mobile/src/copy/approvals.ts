// What the Approvals tab, the revoke-all dialog and the notification prompt say.

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

export const approvalsCopy = {
  explainer: {
    line: "An approval lets an app spend your tokens. Review them now and then, and remove the ones you don't use.",
    gotIt: 'Got it',
  },
  summary: (count: number) =>
    `${String(count)} ${plural(count, 'app can', 'apps can')} spend your tokens`,
  empty: {
    title: 'No approvals yet',
    body: 'When you let an app use your tokens, it shows up here.',
  },
  riskyCount: (count: number) => `${String(count)} ${plural(count, 'looks', 'look')} risky`,
  detail: { appAddress: 'App address' },
  revoking: 'Revoking...',
  unlimited: 'Unlimited',
  anAppTitle: 'An app',
  stale: (age: string) => `Showing what we saw ${age}. Pull to refresh.`,
  staleTitle: 'Showing older data',
  removing: 'Removing access...',
  tryAgain: 'Try again',
  revokeError: (spender: string) => `Couldn't revoke ${spender}. Try again.`,
  revokedHeader: 'Revoked',
  revokedRow: 'Revoked',
  revoke: 'Revoke',
  offlineReason: 'Connect to the internet to revoke.',
  keepWaiting: 'Keep waiting',
  loadingWords: 'Getting your approvals...',
  revokeAll: {
    action: 'Revoke all',
    title: 'Revoke all approvals?',
    body: (count: number) =>
      `${String(count)} ${plural(count, 'app loses', 'apps lose')} access to your tokens. Each one takes a small network fee, and you'll confirm them one at a time.`,
    skipped: (count: number) =>
      `${String(count)} on ${plural(count, 'a network', 'networks')} that can't be reached ${plural(count, 'is', 'are')} left for next time.`,
    cancel: 'Cancel',
    progress: (done: number, total: number) => `Revoking ${String(done)} of ${String(total)}`,
    keepWaiting: 'Keep waiting',
    stop: 'Stop here',
    stopped: (done: number) =>
      `Stopped. ${String(done)} ${plural(done, 'approval was', 'approvals were')} revoked and stay revoked.`,
    finished: 'All approvals revoked',
  },
} as const;

export const prePromptCopy = {
  title: 'Get alerts when it matters',
  body: 'Vigil can tell you right away if an app you approved is attacked, or if someone starts a withdrawal from a vault. Alerts never show amounts or addresses on your lock screen.',
  allow: 'Allow alerts',
  notNow: 'Not now',
} as const;
