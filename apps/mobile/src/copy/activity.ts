export const activityCopy = {
  title: 'Activity',
  filterLabel: 'Activity filter',
  filters: { all: 'All', sent: 'Sent', received: 'Received', approvals: 'Approvals' },
  revoked: (who: string) => `Revoked ${who}`,
  to: (who: string) => `Sent to ${who}`,
  from: (who: string) => `Received from ${who}`,
  status: {
    pending: 'Pending',
    confirmed: 'Confirmed',
    failed: 'Failed',
    replaced: 'Replaced',
    cancelled: 'Cancelled',
    notSent: 'Not sent',
  },
  pendingFor: (seconds: number, feeLow = false) => {
    const minutes = Math.floor(seconds / 60);
    const age =
      seconds < 60
        ? `${String(seconds)} s`
        : minutes < 60
          ? `${String(minutes)} min`
          : `${String(Math.floor(minutes / 60))} h ${String(minutes % 60)} min`;
    return `Pending ${age}${feeLow ? ' \u00b7 fee is low right now' : ''}`;
  },
  revoking: (who: string) => `Revoking ${who}`,
  sendingTo: (amount: string, who: string) => `Sending ${amount} to ${who}`,
  failedLine: 'Failed. Nothing was sent. You paid a network fee.',
  notSentLine: 'Not sent. The network dropped it.',
  feeLine: (fee: string) => `${fee} fee`,
  speedUp: 'Speed up',
  cancel: 'Cancel',
  needsConnection: 'Needs a connection',
  empty: 'Nothing here yet',
  homeEmpty: {
    title: 'No activity yet',
    body: 'Sends, receipts and approvals show up here.',
  },
  // Shown where a token's own symbol would be, when the token never named itself.
  unknownToken: 'unknown token',
  loading: 'Getting your activity...',
  error: "Couldn't load your activity.",
  partial: (network: string) => `Couldn't load activity for ${network}. Pull to try again.`,
  updated: (age: string) => `Updated ${age}`,
  savedOnPhone: 'Showing what is saved on this phone.',
  originalConfirmed: 'Your original send confirmed first. Nothing was cancelled.',
  showHidden: (count: number) => `Show ${String(count)} hidden entr${count === 1 ? 'y' : 'ies'}`,
  hiddenLabel: 'Hidden: possible lookalike or spam',
  loadOlder: 'Load older',
  detailsHeading: 'Details',
  detail: {
    status: 'Status',
    value: 'Value',
    network: 'Network',
    fee: 'Fee',
    copyHash: 'Copy hash',
    hashCopied: 'Copied',
    explorer: 'Explorer',
    block: (network: string, block: string) => `${network} · block ${block}`,
  },
  feePaid: (fee: string) => `Network fee paid: ${fee}`,
  search: { label: 'Search activity', placeholder: 'Name, token or address' },
  approval: {
    approved: (who: string) => `Approved ${who}`,
    blocked: 'Approval blocked',
    limited: 'limited',
    unlimited: 'unlimited',
    noGas: 'no gas spent',
  },
  back: 'Back',
  morph: {
    speedUpVerb: 'speed up',
    replacing: 'Replacing with a higher fee…',
    cancelling: 'Sending a cancel…',
    spedUp: 'Sped up',
    cancelled: 'Cancelled · the money stayed',
    cancelFee: (cost: string) => `Cancel costs about ${cost} more`,
  },
  detailTitle: (verb: string, symbol: string) => `${verb} ${symbol}`,
} as const;
