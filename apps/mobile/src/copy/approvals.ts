// What the Approvals tab, the revoke-all dialog and the notification prompt say.

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

export const approvalsCopy = {
  revokedCaption: 'Approval revoked',
  revokedSafe: 'Safe',
  pill: {
    watching: (count: number) =>
      `Watching ${String(count)} ${plural(count, 'approval', 'approvals')}`,
    watchingNone: 'Watching your approvals',
    cantCheck: "Can't check",
  },
  couldntCheck: {
    title: "Can't check your approvals",
    body: "Vigil couldn't reach its server, so it can't list which apps can spend your tokens. Nothing has changed. Try again in a moment.",
  },
  partial: {
    title: "Some networks weren't checked",
    body: (names: string) => `Couldn't check ${names}. The rest is up to date.`,
    bodyWithOlder: (names: string, older: string, olderCount: number, when: string) =>
      `Couldn't check ${names}. ${older} ${plural(olderCount, 'shows', 'show')} what we saw ${when}.`,
  },
  partialOffline: {
    title: "You're offline",
    body: (names: string) => `Connect to the internet to check ${names}. The rest is up to date.`,
  },
  partialEmpty: {
    title: 'Nothing found on the networks checked',
    body: "Vigil couldn't check the others yet, so this isn't an all clear.",
  },
  filter: { label: 'Filter by network', title: 'Show approvals on' },
  empty: {
    title: 'No approvals yet',
    body: 'When you let an app use your tokens, it shows up here.',
  },
  filterEmpty: {
    risky: { title: 'No risky approvals', body: 'None of your approvals look risky right now.' },
    unlimited: {
      title: 'No unlimited approvals',
      body: 'None of your approvals let an app spend without a limit.',
    },
  },
  detail: { appAddress: 'App address' },
  revoking: 'Revoking...',
  unlimited: 'Unlimited',
  stale: (age: string) => `Showing what we saw ${age}. Pull to refresh.`,
  staleTitle: 'Showing older data',
  removing: 'Removing access...',
  tryAgain: 'Try again',
  revokeError: (spender: string) => `Couldn't revoke ${spender}. Try again.`,
  revoke: 'Revoke',
  offlineReason: 'Connect to the internet to revoke.',
  keepWaiting: 'Keep waiting',
  loadingWords: 'Getting your approvals...',
  slowStuck: 'This is taking longer than usual. Nothing has changed.',
} as const;

export const prePromptCopy = {
  title: 'Get alerts when it matters',
  body: 'Vigil can tell you right away if an app you approved is attacked, or if someone starts a withdrawal from a vault. Alerts never show amounts or addresses on your lock screen.',
  allow: 'Allow alerts',
  notNow: 'Not now',
} as const;
