// Words for the Vault tab, its setup, the owner's dashboard and the guarded vault detail.

/** What a screen calls a guardian whose phone only gave a hardware model. */
export const yourGuardian = 'Your guardian';

/** The same stand-ins lose their capital when a sentence does not start with them; real names stay as typed. */
export function inSentence(name: string): string {
  return name === yourGuardian || name === 'The owner'
    ? name.charAt(0).toLowerCase() + name.slice(1)
    : name;
}

/** How a vault's wait reads, so the setup card and the dashboard never spell it two ways. */
const waitWords = (hours: number): string => `${String(hours)} hours`;

export const vaultTabCopy = {
  title: 'Vault',
  testMode: 'Test mode',
  newVault: 'New vault',
  addSheet: { title: 'Add a vault', create: 'Create a vault' },
  networkLine: (name: string) => `${name} · test network`,
  segments: {
    label: 'Vaults',
    owned: 'My vaults',
    guarded: 'Guarding',
  },
  slow: {
    explain: 'Getting your vaults...',
    stuck: 'This is taking longer than usual. Nothing is lost.',
    tryAgain: 'Try again',
  },
  error: "Couldn't load your vaults. Try again.",
  loadError: {
    title: "Couldn't load your vaults",
    body: 'Nothing is lost. Your vaults are safe on the network.',
  },
  offlineBanner: {
    title: "You're offline",
    message: (age: string) => `Showing what we saw ${age}.`,
  },
  // The page of one vault names that vault, never "your vaults".
  loadErrorOne: {
    title: "Couldn't load this vault",
    body: 'Nothing is lost. This vault is safe on the network.',
  },
  iosNote: {
    title: 'Updates can take about 20 seconds',
    message:
      "Alerts can arrive late on iPhone. Vigil checks every few seconds while it's open. When it's closed, alerts and vault updates can take about 20 seconds or more.",
  },
  conversionFailed: {
    title: 'Guarding needs attention',
    message: "Vigil couldn't finish updating your vaults. Stopping a withdrawal still works.",
  },
  addExisting: 'Add an existing vault',
  testNote: "Vaults run on test networks while they're audited. Test money has no real value.",
  heroTest: 'Test mode. Test funds have no real value.',
  intro: {
    title: 'Keep your main funds in a vault',
    body: "A vault holds your main funds. Withdrawals wait a while, so you can stop one you didn't start. A guardian is someone you trust: they can stop a withdrawal, but never move your funds.",
    steps: [
      { title: 'Back up your wallet', body: 'So a lost phone never loses the vault.' },
      { title: 'Choose a waiting time', body: 'How long a withdrawal waits.' },
      { title: 'Pair a guardian', body: 'Someone you trust, with Vigil on their own phone.' },
    ],
    start: 'Create a vault',
    mainnetTitle: 'Vaults work on test networks for now',
    mainnetBody:
      "Real-money vaults aren't available yet. Switch to a test network in Settings to try one.",
    openNetworks: 'Open network settings',
  },
  setup: {
    title: 'Set up a vault',
    nameLabel: 'Vault name',
    namePlaceholder: 'My vault',
    delayLabel: 'Waiting time',
    delayHint: 'A withdrawal waits this long, so your guardian can stop it.',
    delay: waitWords,
    delaySub: (hours: number) => `A withdrawal takes ${waitWords(hours)}`,
    prerequisites: 'Before you start',
    backedUp: 'Wallet backed up',
    backUpFirst: 'Back up first',
    backUpNow: 'Back up now',
    fees: 'Enough for the fee',
    addFees: (amount: string, symbol: string) => `Add ${amount} ${symbol} for fees`,
    feesUnchecked: "Couldn't check your balance for the fee.",
    feesUncheckedWord: "Couldn't check",
    checkAgain: 'Check again',
    needsFeeCheck: 'a fee check',
    receive: 'Receive',
    create: 'Create vault',
    missing: (what: string) => `Needs: ${what}`,
    offline: 'Connect to the internet to set up a vault.',
    creating: 'Creating your vault',
    confirming: 'Confirming on the network',
    creatingExplain: 'Creating your vault...',
    confirmingExplain: 'Confirming on the network...',
    keepWaiting: 'Keep waiting',
    safeToLeave: 'Nothing is lost if you leave.',
    failed: "Couldn't finish. Nothing was lost. Try again.",
    mismatch: "This vault doesn't match what was set up. Don't send funds to it.",
    unfinishedTitle: "Setup wasn't finished",
    unfinishedBody: 'Your vault was started but not confirmed yet.',
    continue: 'Continue setup',
    tryAgain: 'Try again',
  },
  dashboard: {
    concept:
      "A vault holds your main funds. Withdrawals wait a while, so you can stop one you didn't start.",
    guardianRow: 'Guardian',
    waitsShort: (hours: number) => `Waits ${waitWords(hours)}`,
    noGuardian: 'No guardian yet',
    addGuardian: 'Add a guardian',
    guardianQuiet: (age: string) => `Your guardian's phone hasn't checked in for ${age}.`,
    networkAndWait: (network: string, hours: number) =>
      `${network} · test network · money leaves after a ${String(hours)}-hour wait`,
    deposit: 'Deposit',
    withdraw: 'Withdraw',
    move: 'Move to a new phone',
    queueTitle: 'Waiting to leave',
    waitRow: 'Wait before money leaves',
    waitHours: waitWords,
    heldTitle: 'Held in the vault',
    heldCoin: 'Ethereum',
    ready: (left: string) => `Ready in ${left}`,
    due: 'Ready now',
    queueCard: {
      route: (network: string) => `Vault to your wallet · ${network}`,
      queued: 'Queued',
      ready: 'Ready',
      unlocksIn: 'Unlocks in',
      queuedAt: (when: string) => `Queued ${when}`,
    },
    release: 'Release',
    lowGas: (amount: string, symbol: string) =>
      `This wallet needs about ${amount} ${symbol} more for the fee.`,
    withdrawNeedsGuardian: 'Add a guardian to withdraw.',
    withdrawNeedsGas: 'Add fees to withdraw.',
    sending: 'Sending to the network...',
    keepWaiting: 'Keep waiting',
    checkLater: 'Check later',
    createAnother: 'Create another vault',
    limit: (max: number) => `You have ${String(max)} vaults, the most this wallet can own.`,
    list: {
      // The stand-in for an unnamed guardian starts a sentence on its own but not after "by".
      guardedBy: (name: string) =>
        `Guarded by ${name === yourGuardian ? yourGuardian.toLowerCase() : name}`,
      waiting: (count: number, left: string) => `${String(count)} waiting · ${left} left`,
      noGuardian: 'No guardian yet',
    },
    mismatchTitle: "This vault doesn't match",
    mismatchBody: "This vault doesn't match what was set up. Don't send funds to it.",
    mismatchNote:
      "Withdraw, Receive and Top up stay off until the vault matches what was set up. Your guardian can still stop anything that's waiting.",
    tiles: { withdraw: 'Withdraw', receive: 'Receive', topUp: 'Top up' },
  },
  guarding: {
    emptyTitle: "You're not guarding anyone yet",
    emptyBody: 'When a friend asks you to watch their vault, it shows up here.',
    join: "Join someone's vault",
    guardAgain: 'New phone? Guard again',
    limit: (max: number) =>
      `This phone is guarding ${String(max)} vaults, the most it can guard. Stop guarding one to add another.`,
    status: {
      quiet: 'All quiet',
      waiting: (count: number) => `${String(count)} waiting`,
      waitingToJoin: 'Waiting to join',
      notReachable: 'Not reachable',
      replaced: 'Replaced',
      mismatch: "Doesn't match",
      changed: 'Settings changed',
    },
    statusWord: {
      quiet: 'Quiet',
      waiting: 'Waiting',
      waitingToJoin: 'Joining',
      notReachable: 'Offline',
      replaced: 'Replaced',
      mismatch: 'Check',
      changed: 'Check',
    },
  },
  guardian: {
    title: 'Guardian',
    // The name above is the guardian's phone, so the sentence speaks of the guardian instead.
    explain:
      "Lost your guardian's phone, or want someone else? Your guardian approves the change once, from their phone or after restoring their guardian words on a new one. Nothing changes without that approval.",
    choose: 'Choose a new guardian',
  },
  detail: {
    detailsTitle: 'Details',
    owner: 'Owner',
    network: 'Network',
    wait: 'Wait before money leaves',
    since: 'Guarding since',
    vaultCode: 'Vault code',
    showVaultCode: 'Show vault code',
    vaultCodeFailed: "Couldn't make the vault code. Try again.",
    releaseWithdrawal: 'Release a withdrawal',
    queueEmptyTitle: 'Nothing waiting',
    queueEmptyBody: (name: string) =>
      `If ${name} starts a withdrawal, it shows here and you get an alert.`,
    queueTitle: 'Withdrawals waiting',
    ready: (left: string) => `${left} left`,
    stop: 'Stop this withdrawal',
    stopAll: 'Stop all withdrawals',
    holdVerb: 'stop',
    gas: 'Stopping uses a small network fee from this wallet.',
    gasLow: (amount: string, symbol: string) =>
      `This wallet needs about ${amount} ${symbol} more to stop a withdrawal.`,
    topUp: 'Top up',
    offline: (age: string) =>
      `Showing what we saw ${age}. You can't stop a withdrawal without a connection.`,
    waitingToJoin: (name: string) => `Waiting for ${name} to finish pairing.`,
    mismatch: (name: string) => `This vault doesn't match what ${name} set up. Don't rely on it.`,
    replaced: (name: string) => `${name} replaced you as guardian.`,
    remove: 'Remove',
    stopGuarding: 'Stop guarding',
    stoppingSteps: {
      'adding-fees': 'Adding fees for this guardian account...',
      signing: 'Stopping the withdrawal...',
      sending: 'Waiting for the network...',
    },
    stuck: 'Still trying. The withdrawal is still waiting, so there is time.',
    keepWaiting: 'Keep waiting',
    tryAgain: 'Try again',
    stopFailed: "Couldn't stop it. The withdrawal is still waiting. Try again.",
    stopped: 'Stopped. The money stays put.',
    leaveTitle: (name: string) => `Stop guarding ${name}?`,
    leaveBody: (owner: string) =>
      `Vigil doesn't tell ${inSentence(owner)}, so tell them yourself. Choosing a new guardian needs your approval, so help with that before you stop. ${owner}'s money stays where it is.`,
    leaveConfirm: 'Stop guarding',
    leaveCancel: 'Cancel',
    leaveFailed:
      "Couldn't stop guarding. You're still this vault's guardian. Check your connection and try again.",
    heroWaiting: 'Money is about to leave',
    heroQuiet: 'Nothing is moving',
    loadError: "Couldn't load this vault. Try again.",
  },
} as const;
