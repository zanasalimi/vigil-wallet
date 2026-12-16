// Every user-facing sentence of the wallet screens, keyed by the id used in the product spec.
// Functions take the values a sentence needs so wording stays in one place.

import { lockCopy } from './lock';
import { onboardingCopy } from './onboarding';

export const copy = {
  guardian: {
    idle: "Vigil's guardian",
    happy: "Vigil's guardian, smiling",
    scan: "Vigil's guardian, checking",
    warn: "Vigil's guardian, concerned",
    alarm: "Vigil's guardian, alarmed",
    sleep: "Vigil's guardian, resting",
    ok: "Vigil's guardian, all clear",
  },
  home: {
    send: 'Send',
    receive: 'Receive',
    approvals: 'Approvals',
  },
  network: {
    mainnetBannerTitle: 'Mainnet \u00b7 not audited',
    mainnetBannerBody: 'Only use amounts you can afford to lose.',
    unreachable: (network: string, time: string) =>
      `Can't reach ${network} right now. Balances shown are from ${time}.`,
    sourcesDisagree: "Vigil's data sources disagree about this network right now.",
    balanceUnconfirmed: "Couldn't confirm this balance. Two sources show different amounts.",
    stale: 'Network data is more than 2 minutes old.',
  },
  send: {
    unknownNetworkCode: "This code is for a network Vigil doesn't support.",
    otherModeCode: (network: string, mainnet: boolean) =>
      mainnet
        ? `This code is for ${network}, a mainnet. Turn on mainnet in Settings to use it.`
        : `This code is for ${network}, a test network. Turn off mainnet in Settings to use it.`,
    feesIgnored: 'Vigil sets the network fee itself. Fee values in the code were ignored.',
    tokenNotHeld: (symbol: string, network: string) => `You don't hold ${symbol} on ${network}.`,
    broadcastUnreachable: "Couldn't reach the network. Your transaction wasn't sent. Try again.",
    tokenCodeNoNetwork:
      "This code asks for a token but doesn't say which network. Ask the sender for a new code.",
    tokenCodeUnlisted:
      "This code asks for a token Vigil doesn't list. Ask the sender for a new code, or add the token first.",
    scanNotUsable: "This code isn't an address, payment request or WalletConnect code.",
    signerUnavailable: "Signing isn't available in this build yet.",
    locked: 'Vigil is locked. Unlock to send.',
    blocked: 'This send was stopped. Nothing was sent.',
  },
  receive: {
    title: 'Receive',
    networkMenuHeading: 'Same address on every network',
    worksEverywhereTitle: 'Works on every network',
    worksEverywhereBody: (network: string) =>
      `Tell the sender to pick ${network}. Tokens sent on another network still arrive, just there.`,
    testModeTitle: 'Test mode',
    testModeBody: 'Test funds have no real value.',
    copied: 'Address copied',
    copy: 'Copy',
    copiedLabel: 'Copied',
    share: 'Share',
    qrLabel: 'QR code for your address',
    gettingAddress: 'Getting your address...',
    offline: "You're offline. Your address still works.",
    backupTitle: 'Back up before you receive',
    backupBody: 'If you lose this phone before backing up, anything you receive is lost.',
    backupAction: 'Back up now',
    backupLater: 'Later',
    network: 'Network',
  },
  approvals: {
    title: 'Approvals',
    tab: 'Approvals',
    pill: (count: number) => (count === 1 ? '1 approval' : `${String(count)} approvals`),
    pillDescription: (count: number, risky: number) =>
      `${count === 1 ? '1 approval' : `${String(count)} approvals`}, ${risky === 0 ? 'none risky' : `${String(risky)} risky`}`,
    noticeTitle: "Revoke didn't finish",
    bannerTitle: (count: number) => `${String(count)} approvals need a look`,
    bannerOne: (amount: string) => `${amount} to a contract Vigil can't verify`,
    bannerOneTitle: '1 approval needs a look',
    bannerMany: 'Open Approvals to review them.',
    filters: { all: 'All', risky: 'Risky', unlimited: 'Unlimited' },
    filterLabel: 'Approval filter',
    allNetworks: 'All networks',
    loading: (network: string) => `Looking for approvals on ${network}`,
    scanning: (count: number) => `Still scanning older activity. Showing ${String(count)} so far.`,
    updated: (when: string) => `Updated ${when}`,
    stale: (when: string) =>
      `Showing what was found ${when}. New approvals may be missing until Vigil reconnects.`,
    partialRisk: "Vigil couldn't check some of these spenders, so they are not marked safe.",
    unverifiedToken: 'Unverified token',
    notRevocable:
      "Vigil couldn't confirm this approval on the network, so it can't be revoked here yet. Try again in a moment.",
    emptyTitle: 'No approvals',
    emptyBody: 'No contract can move your tokens right now.',
    filterEmptyTitle: 'Nothing in this filter',
    filterEmptyBody: 'Your approvals are still there. Show them all or pick another filter.',
    showAll: 'Show all approvals',
    chainFailed: (network: string) => `Couldn't load ${network}.`,
    retry: 'Retry',
    offline: "You're offline. Revoking needs a connection.",
    offlineEmpty: "You're offline. Connect to see your approvals.",
    offlineEmptyBody: 'Nothing has changed. Vigil lists them again once you are back online.',
    limitedTitle: 'Limited protection',
    backendDown: "Couldn't load approvals. Vigil's server didn't answer.",
    backendDownBody: 'Your wallet is not affected. Try again in a moment.',
    revoke: 'Revoke',
    revoking: 'Revoking…',
    revokeA11y: (title: string) => `Revoke ${title}`,
    revokedToast: (spender: string, symbol: string) =>
      `Revoked. ${spender} can no longer move your ${symbol}.`,
    revokedPermitsEnded: (spender: string, symbol: string) =>
      `Revoked. ${spender} can no longer move your ${symbol}, and the permits you signed for it earlier were cancelled. A permit signed for a much later step may still work, so do not sign anything more for this app.`,
    revokedPermitsLeft: (spender: string, symbol: string) =>
      `Revoked. ${spender} can no longer move your ${symbol}, but permits you signed for it earlier were not cancelled and may still work.`,
    permitNote:
      'Revoking also cancels most permits you have already signed for this app, which would otherwise still work. A permit signed for a much later step is not covered. Your phone asks you to confirm two network transactions, and each one pays a fee.',
    revokeFailed: "The revoke didn't go through. The approval is still active. Try again.",
    shortOfFee: (amount: string, network: string) =>
      `You need ${amount} more on ${network} to pay the network fee.`,
    watchOnly: 'Watch-only account. Import its key to revoke.',
    detail: {
      spender: 'Spender',
      network: 'Network',
      token: 'Token',
      amount: 'Amount',
      approved: 'First approved',
      why: 'What Vigil found',
      copy: 'Copy address',
      close: 'Close',
    },
    unlimited: 'Unlimited',
    helpTitle: 'About this label',
    unknownReason: "Vigil found something it can't explain here. Treat it as unknown.",
  },
  account: {
    switchTitle: 'Accounts',
    kind: { imported: 'Imported', watch: 'Watch only' },
    noPrice: 'No price',
    updating: 'Updating\u2026',
    unavailable: 'No account is available in this build yet.',
  },
  onboarding: onboardingCopy,
  splash: { name: lockCopy.wordmark },
  lock: lockCopy,
  backup: {
    bannerTitle: 'Back up your wallet',
    bannerAction: 'Back up',
    bannerBody: 'Takes a minute. Do it before you receive funds.',
  },
  vault: {
    tab: 'Vault',
    title: 'Vault',
    tile: 'Vault',
    explainer: [
      {
        id: 'safer',
        title: 'A safer place for most of your money',
        body: 'A vault holds your funds in a shared account that needs two phones to control.',
      },
      {
        id: 'delay',
        title: 'Taking money out takes time',
        body: (hours: number) =>
          `A withdrawal waits ${String(hours)} hours before it can leave. That gives you time to stop it if it wasn't you.`,
      },
      {
        id: 'guardian',
        title: 'You need a second phone',
        body: (symbol: string) =>
          `It's called the guardian. It can stop a withdrawal on its own, and it must approve releasing one early. It holds only a little ${symbol} to pay for stopping.`,
      },
    ],
    setUp: 'Set up a vault',
    prereqTitle: 'Before you start',
    prereqBody: 'A vault needs these in place. Each one that is missing says how to fix it.',
    prereqBackup: 'Backup of this phone is complete',
    prereqBackupFix:
      'If this phone is lost, a vault cannot be reached without a backup. Back up your wallet first.',
    prereqBackupAction: 'Back up now',
    prereqBalance: (symbol: string) => `${symbol} to pay the network fee`,
    prereqBalanceFix: (symbol: string, network: string) =>
      `This account has no ${symbol} on ${network} to pay the fee for creating the vault. Receive some first.`,
    prereqBalanceAction: (symbol: string) => `Receive ${symbol}`,
    prereqPhone: 'A second phone with Vigil',
    prereqPhoneFix: 'The second phone becomes the guardian. Install Vigil on it before you go on.',
    prereqPhoneConfirm: 'I have a second phone with Vigil installed',
    prereqContinue: 'Continue',
    unsupportedTitle: "Vaults aren't available on this network yet",
    unsupportedBody: 'Switch to a test network to try one.',
    setupTitle: 'New vault',
    guardianInvalid: 'That is not a valid address.',
    pairGuardian: 'Pair a guardian phone',
    pairedGuardian: 'Paired guardian phone',
    delayLabel: 'Withdrawal delay',
    delayOption: (hours: number) => `${String(hours)} hours`,
    gasLine: (amount: string) => `Gas for your guardian: ${amount}`,
    gasLineBody: 'Sent to the guardian so it can stop withdrawals.',
    feeLine: (amount: string) => `Network fee up to ${amount}`,
    keepApartTitle: 'Keep the guardian apart',
    keepApart:
      "Keep the guardian phone somewhere else. If one person has both phones and your PINs, the delay can't protect you.",
    create: (network: string) => `Create vault on ${network}`,
    creating: 'Creating your vault',
    creatingBody: 'Confirm on the next screen. Keep this open.',
    confirming: 'Checking your vault on the network',
    confirmingBody:
      'Vigil only calls it protected once the network shows exactly what was planned.',
    mismatchTitle: "This vault isn't set up as expected",
    mismatchBody:
      "Vigil won't use it. No funds were put in it. Pair your guardian phone again to create a new vault, or send the details to support.",
    mismatchField: (field: string) => `First difference: ${field}`,
    startAgain: 'Start again',
    unfinishedTitle: "Your vault setup didn't finish",
    unfinishedBody:
      "Vigil can't find your vault on the network yet. It may still be confirming. Check again, or start again if you stopped it. Vigil won't send anything on its own.",
    checkAgain: 'Check again',
    protectedLabel: (hours: number) => `Protected, ${String(hours)} hour delay`,
    depositTitle: 'Deposit',
    depositNote: (network: string) =>
      `Send only on ${network}. This address has no vault on other networks.`,
    copyAddress: 'Copy vault address',
    qrLabel: 'QR code of the vault address',
    queueTitle: 'Waiting to leave',
    queueEmptyTitle: 'Nothing waiting',
    queueEmptyBody: 'Withdrawals you start show up here with a countdown.',
    queueLoading: 'Reading the queue from the network',
    queueFailedTitle: "Couldn't read the queue",
    queueFailedBody: "Vigil couldn't prove the waiting withdrawals against the network. Try again.",
    queueUnavailable: 'The vault could not be reached. Check your connection and try again.',
    queueTruncated: (n: number) => `Showing the first ${String(n)} withdrawals.`,
    foreignTitle: 'Not queued from this phone',
    foreignBody: "If you didn't expect this, cancel it with your guardian.",
    fromHere: 'Queued from this phone',
    serverIgnoredTitle: 'Showing the queue from the network',
    serverIgnoredBody: "Vigil's server list didn't match the chain, so it was ignored.",
    status: { cooling: 'Waiting', ready: 'Ready', expired: 'Expired' },
    historyTitle: 'Earlier withdrawals',
    closedStatus: { executed: 'Executed', cancelled: 'Cancelled', unknown: 'Closed' },
    closedNote: {
      executed: 'Released to the recipient.',
      cancelled: 'Stopped. Nothing was sent.',
      unknown: "No longer waiting. Vigil couldn't tell whether it was sent or stopped.",
    },
    historyIncompleteTitle: 'Some earlier withdrawals are missing',
    historyIncompleteBody:
      "Vigil couldn't prove them against the network, so it doesn't show them. Try again in a moment.",
    countdown: (text: string) => `Ready in ${text}`,
    readyNow: 'Ready to release',
    expiredNote: 'Too old to release. Clear it to free the queue.',
    execute: 'Release',
    clearExpired: 'Clear expired',
    cancel: 'Cancel',
    cancelAll: (n: number) => `Cancel all (${String(n)})`,
    cancelSheetTitle: 'Cancel on your guardian phone',
    cancelSheetBody:
      "Only the guardian can stop a withdrawal, so a stolen phone can't undo your cancel. Open Vigil on the guardian; it needs a connection.",
    cancelSheetOk: 'OK',
    withdraw: 'Withdraw',
    withdrawTitle: 'Start a withdrawal',
    withdrawTo: 'Send to',
    withdrawAmount: (symbol: string) => `Amount (${symbol})`,
    withdrawInvalidAmount: 'Enter an amount above zero.',
    withdrawNote: (hours: number) => `It can leave after ${String(hours)} hours.`,
    withdrawConfirm: 'Start withdrawal',
    guardianLowTitle: 'Your guardian is low on gas',
    guardianLowBody: (amount: string) =>
      `It may not be able to stop a withdrawal. Top it up with ${amount}.`,
    topUp: 'Top up guardian',
    testTitle: 'Test your vault',
    testBody: 'Make a small deposit and cancel a withdrawal once, so you know it works.',
    testDone: 'Mark as tested',
    offline: 'You are offline. The vault is shown as of the last read.',
    retry: 'Try again',
    noticeTitle: 'Not completed',
    notice: {
      cancelled: 'Cancelled. Nothing was sent.',
      locked: 'Unlock Vigil to continue.',
      offline: "Couldn't reach the network. Nothing was sent.",
      failed: "That didn't go through. Nothing was lost; try again.",
      full: 'This phone already holds as many vaults as it can. Nothing was created.',
      reverted:
        'The network undid the setup. Nothing was lost. Pair your guardian phone again to try with new details.',
      wouldFail: 'The network would refuse this right now. Nothing was sent.',
      wouldFailWhy: (reason: string) => `The network would refuse this: ${reason}`,
      blocked: 'Vigil stopped this. The sheet said why. Nothing was sent.',
      shortOfFunds: (amount: string, network: string) =>
        `You need ${amount} more on ${network} to do this.`,
      setup: 'Your vault is ready.',
      queue: 'Withdrawal started. It will wait before it can leave.',
      execute: 'Released. Check your history.',
      clearExpired: 'Cleared.',
      topUp: 'Sent to your guardian.',
    },
    mismatchFields: {
      singleton: 'Safe version',
      proxyCode: 'Safe code',
      fallbackHandler: 'fallback handler',
      owners: 'owners',
      threshold: 'signature threshold',
      guard: 'transaction guard',
      modules: 'enabled modules',
      delayCode: 'delay module code',
      delayOwner: 'delay module owner',
      delayAvatar: 'delay module vault',
      delayTarget: 'delay module target',
      delayGuard: 'delay module guard',
      delayCooldown: 'delay length',
      delayExpiration: 'delay expiry',
      delayModules: 'delay module list',
      cancellerCode: 'canceller code',
      notDeployed: 'vault not found',
    },
  },
  pairing: {
    title: 'Pair phones',
    ownerTitle: 'Pair a guardian phone',
    guardianTitle: 'Pair with the main phone',
    starting: 'Getting ready',
    startingBody: 'This takes a moment.',
    showCommitTitle: 'Show this to the guardian phone',
    showCommitBody:
      'On the guardian phone, choose Pair with the main phone and scan this code. Hold the phones close, screens facing.',
    showReplyTitle: 'Show this to the main phone',
    showReplyBody: 'Ask the main phone to scan this code, then choose Next on this phone.',
    showRevealTitle: 'Show this to the guardian phone',
    showRevealBody:
      'Let the guardian phone scan this code. When it shows six digits, choose Next on this phone.',
    scanReplyTitle: "Scan the guardian phone's code",
    scanCommitTitle: "Scan the main phone's code",
    scanRevealTitle: "Scan the main phone's second code",
    scanPlanTitle: 'Scan the vault details',
    scanHint:
      'Point the camera at the other phone. The code can have several parts and moves by itself.',
    scanProgress: (have: number, total: number) =>
      `Got ${String(have)} of ${String(total)} parts. Keep the camera on the code.`,
    scanWaiting: 'Waiting for the other phone',
    part: (index: number, total: number) => `Part ${String(index)} of ${String(total)}`,
    nextPart: 'Show next part',
    pause: 'Pause',
    resume: 'Resume',
    shareFrames: 'Share as text',
    qrLabel: (index: number, total: number) =>
      `Pairing code, part ${String(index)} of ${String(total)}`,
    next: 'Next',
    cameraDeniedTitle: 'Camera is off for Vigil',
    cameraDeniedBody:
      'Allow the camera in Settings to scan the other phone, or paste the text the other phone shows.',
    cameraAsk: 'Allow camera',
    openSettings: 'Open Settings',
    paste: 'Paste',
    pasteEmpty: 'Nothing to use yet. Type or paste the text from the other phone first.',
    fieldLabel: 'Text from the other phone',
    fieldHelper: 'Type it or paste it. Use this when the camera is off or you cannot aim it.',
    useText: 'Use text',
    compareWaiting: 'Compare the digits',
    compareWaitingBody:
      'Vigil shows the six digits in its own window. Check that both phones show the same ones.',
    mismatchTitle: "The digits didn't match",
    mismatchBody:
      'Nothing was saved. Start again, and if it happens twice, do it in person on a different network.',
    planTitle: 'Show the vault to the guardian',
    planBody:
      'The guardian scans this and checks it is the vault you agreed on. Then choose Create the vault.',
    guardianJoined: 'The guardian joined. Continue',
    joinedTitle: 'Joined',
    joinedBody: "This phone will watch the vault once it's on the network.",
    offlineTitle: "You're offline",
    offlineBody:
      "Pairing works without a connection. Vigil can only check the vault on the network once you're back online.",
    cancelledTitle: 'Pairing stopped',
    cancelledBody: 'Nothing was saved.',
    tryAgain: 'Try again',
    close: 'Close',
    failedTitle: "Pairing didn't work",
    failed: {
      expired: {
        title: 'This code has expired',
        body: 'Codes only last five minutes. Start again on both phones.',
      },
      wrong: {
        title: 'That is not the code we expected',
        body: 'Scan the code the other phone is showing now, one step at a time.',
      },
      tampered: {
        title: "The other phone's code doesn't check out",
        body: 'It does not match what was agreed. Start again, in person.',
      },
      plan: {
        title: "That isn't the vault you agreed on",
        body: "The details don't match the two phones you paired. Nothing was saved.",
      },
      full: {
        title: 'This phone is watching as many vaults as it can',
        body: 'A phone can guard up to 8 vaults. Nothing was saved. Use another phone to guard this one.',
      },
      same: {
        title: 'Both phones show the same account',
        body: 'The guardian has to be a different phone with its own recovery phrase.',
      },
      locked: { title: 'Vigil is locked', body: 'Unlock it, then start again.' },
      other: { title: "Pairing didn't work", body: 'Start again. Nothing was saved.' },
    },
  },
  release: {
    open: 'Withdraw with your guardian',
    openNote: 'Releases funds now. Your guardian phone has to approve it.',
    title: 'Withdraw with your guardian',
    formNote:
      'Both phones sign this one transfer. It leaves right away, without the usual waiting time.',
    to: 'Send to',
    amount: (symbol: string) => `Amount (${symbol})`,
    invalidTo: 'Enter a valid address.',
    invalidAmount: 'Enter an amount above zero.',
    ask: 'Ask the guardian',
    signingTitle: 'Signing',
    signingBody: 'Confirm on this phone. Nothing leaves yet.',
    waitingTitle: 'Waiting for your guardian',
    waitingBody:
      'On the guardian phone, open Vigil and choose Review a withdrawal, then scan this code.',
    timeLeft: (left: string) => `${left} left to answer`,
    timeLeftLabel: (left: string) => `${left} left for the guardian to answer`,
    scanTitle: "Scan the guardian's answer",
    scanBody: 'The guardian phone shows a code once it has approved. Scan it here.',
    submittingTitle: 'Sending',
    submittingBody: 'Checking the vault once more, then sending to the network.',
    sentTitle: 'Withdrawal sent',
    sentBody: (hash: string) => `The network has it. Reference ${hash}.`,
    cancel: 'Stop waiting',
    cancelNote:
      'Stopping sends nothing. If the guardian phone already approved, that approval stays valid until another vault transaction runs.',
    startAgain: 'Start again',
    done: 'Done',
    close: 'Close',
    guardianTitle: 'Review a withdrawal',
    guardianScanTitle: "Scan the main phone's request",
    guardianScanBody: 'The main phone shows a code when a withdrawal with the guardian starts.',
    checkingTitle: 'Checking the request',
    checkingBody: 'Reading the vault from the network. Nothing is signed yet.',
    reviewTitle: 'Withdrawal requested',
    reviewBody: (peer: string) =>
      `${peer} asks you to approve a withdrawal. The next screen shows exactly what it does.`,
    reviewFingerprint: 'Request fingerprint',
    approve: 'Review and approve',
    replacementTitle: 'Replace this guardian',
    replacementBody: (peer: string) =>
      `${peer} asks to take this phone out as the guardian of its vault and put another phone in its place. After it runs, this phone can no longer stop withdrawals.`,
    replacementWho: 'The new guardian',
    replacementApprove: 'Review and approve the replacement',
    decline: 'Decline',
    guardianSigningTitle: 'Signing',
    guardianSigningBody: 'Confirm on this phone.',
    answeredTitle: 'Approved',
    answeredBody: 'Show this code to the main phone. It is not a secret.',
    declinedTitle: 'Declined',
    declinedBody: 'You signed nothing. The main phone will time out.',
    tryAgain: 'Try again',
    failedTitle: 'Nothing was sent',
    expiredTitle: 'Request expired',
    failure: {
      unavailable: 'There is no vault to release from on this phone.',
      offline: "Couldn't reach the network. Nothing was sent. Connect and try again.",
      locked: 'Unlock Vigil to continue.',
      cancelled: 'Cancelled. Nothing was sent.',
      blocked: 'Vigil stopped this. The sheet said why. Nothing was sent.',
      mismatch: "The vault on the network isn't set up as you agreed. Nothing was sent.",
      stale: 'This request is out of date. The vault changed since it was sent. Start it again.',
      expired: 'This request ran out of time. Nothing was sent. Start it again.',
      tampered:
        "This isn't the answer to your request, or it was changed on the way. Nothing was sent.",
      unreadable: "That didn't scan as a whole code. Scan it again.",
      wouldFail: 'The network would refuse this right now. Nothing was sent.',
      shortOfFee: "You don't have enough to pay the network fee. Nothing was sent.",
      failed: "That didn't go through. Nothing was lost; try again.",
      wrongVault: "This request is for a vault this phone doesn't guard. Nothing was signed.",
      wrongNetwork:
        'This request is for a different network than this phone watches. Nothing was signed.',
    },
  },
  replaceGuardian: {
    open: 'Replace guardian',
    openNote: 'Pair a new phone to guard this vault. The current guardian still has to approve.',
    title: 'Replace guardian',
    readyTitle: 'Ready to replace',
    readyBody: (oldLabel: string, newLabel: string) =>
      `${newLabel} will take over from ${oldLabel}. ${oldLabel} has to approve on its own screen, so keep it close.`,
    ask: 'Ask the current guardian',
    pairAgain: 'Pair a different phone',
    signingTitle: 'Signing',
    signingBody: 'Confirm on this phone with your PIN and hold. Nothing changes yet.',
    waitingTitle: (oldLabel: string) => `Waiting for ${oldLabel}`,
    waitingBody: (oldLabel: string) =>
      `On ${oldLabel}, open Vigil and choose Review a withdrawal, then scan this code. It shows that it is being replaced.`,
    scanTitle: "Scan the current guardian's answer",
    scanBody: 'The current guardian shows a code once it has approved. Scan it here.',
    submittingTitle: 'Sending',
    submittingBody: 'Checking the vault once more, then sending to the network.',
    confirmingTitle: 'Waiting for the network',
    confirmingBody:
      'The change is on its way. Vigil records the new guardian only after the network shows it.',
    doneTitle: 'Guardian replaced',
    doneBody: (newLabel: string) =>
      `${newLabel} is recorded as your guardian. It can't stop a withdrawal until it has scanned the vault code.`,
    handoverTitle: 'Show this to the new guardian',
    handoverBody:
      'On the new guardian, scan this code in the step that asks for the vault. It names the vault and holds no secret.',
    handoverUnavailable:
      "The vault code couldn't be made just now. Open the Vault tab and choose Show the vault code to try again.",
    done: 'Done',
    showHandover: 'Show the vault code',
    handoverPendingLabel: (label: string) => `Waiting for ${label} to join`,
    handoverPendingTitle: "The new guardian hasn't joined yet",
    handoverPendingBody: (label: string) =>
      `${label} can't stop a withdrawal until it has scanned the vault code.`,
    handoverConfirm: 'The guardian shows the vault',
    handoverConfirmNote: "Choose this only once the new guardian's screen shows this vault.",
    handoverRetry: 'Try again',
    handoverLoading: 'Making the vault code',
    handoverLoadingBody: 'This takes a moment.',
    cancel: 'Stop waiting',
    cancelNote:
      'Stopping sends nothing. If the guardian phone already approved, that approval stays valid until another vault transaction runs.',
    startAgain: 'Try again',
    checkAgain: 'Check again',
    close: 'Close',
    failedTitle: 'Nothing changed',
    expiredTitle: "The current guardian didn't answer",
    failure: {
      unavailable: 'There is no vault here to replace a guardian for, or this phone cannot do it.',
      offline: "Couldn't reach the network. Nothing changed. Connect and try again.",
      locked: 'Unlock Vigil to continue.',
      cancelled: 'Cancelled. Nothing changed.',
      blocked: 'Vigil stopped this. The sheet said why. Nothing changed.',
      mismatch: "The vault on the network isn't set up as you agreed. Nothing changed.",
      stale: 'The vault changed since the request was made. Nothing changed. Start again.',
      // The old guardian is needed. Declined, away and lost all end here, so nothing says which.
      expired:
        "Only the current guardian can approve this, and it didn't in time. If that phone is lost, restore it from its recovery words, or withdraw everything through the waiting time to a new vault. Nothing changed.",
      tampered:
        "This isn't the answer to your request, or it was changed on the way. Nothing was sent.",
      unreadable: "That didn't scan as a whole code. Scan it again.",
      wouldFail: 'The network would refuse this right now. Nothing changed.',
      shortOfFee: "You don't have enough to pay the network fee. Nothing changed.",
      reverted: 'The network refused the change. Nothing changed. Check the vault, then try again.',
      different:
        "The vault on the network doesn't show the new guardian. Nothing was recorded. Check the vault before you try again.",
      refused:
        "Vigil couldn't record the new guardian. The vault on the network may already have it. Check again.",
      unconfirmed:
        "The change was sent but isn't confirmed yet. Check again in a moment. Nothing was recorded until the network shows it.",
      failed: "That didn't go through. Nothing was lost; try again.",
    },
  },
  guardianMode: {
    badge: 'Guardian mode',
    codeTitle: 'Vault code',
    codeBody:
      'If you lose your main phone, scan this code on the new one after you restore it. It names the vault and holds no secret.',
    codeLabel: 'QR code that names this vault',
    pairedHeadline: (name: string) =>
      name === '' ? 'Watching the vault' : `Watching ${name}'s vault`,
    pairedBody:
      'This phone can stop withdrawals on its own. Releasing one early also needs the main phone.',
    emptyTitle: 'Nothing waiting',
    emptyBody:
      'No withdrawals are queued. Vigil checks the vault when you open it and when it is told something changed.',
    queueTitle: 'Withdrawals',
    requestTitle: 'Withdrawal requested',
    requestBody: (amount: string, to: string, left: string) => `${amount} to ${to} · ${left} left`,
    readyBody: (amount: string, to: string) => `${amount} to ${to} · ready to go out`,
    stopOne: 'Stop this withdrawal',
    stopAll: 'Stop all',
    stopAllCount: (n: number) => `Stop all (${String(n)})`,
    earlier: (n: number) =>
      n === 1
        ? 'This also stops 1 earlier withdrawal.'
        : `This also stops ${String(n)} earlier withdrawals.`,
    detailTitle: 'Withdrawal',
    detailTo: 'To',
    detailAmount: 'Amount',
    detailVault: 'Vault',
    detailData: 'Call data',
    detailDataNone: 'No data. A plain transfer.',
    detailDelay: 'Waiting time left',
    detailQueued: 'Queued from',
    detailQueuedUnknown: 'Unknown phone',
    stopConfirmNote: 'You will confirm on the next screen.',
    pairedRow: (name: string) => `Paired with ${name}`,
    pairedSince: (when: string) => `Since ${when}`,
    notPairedTitle: 'Not paired yet',
    notPairedBody: 'Open Vigil on the other phone, choose Vault, and set up a vault.',
    pair: 'Pair with the main phone',
    waitingTitle: 'Waiting for the vault',
    waitingBody: "The vault isn't on the network yet. Keep this screen open or come back.",
    waitingOffline: "You're offline. Connect to check the vault.",
    mismatchTitle: "This vault isn't set up as expected",
    mismatchBody:
      "Vigil won't watch it and won't stop anything in it. Ask the main phone to start again.",
    replacedTitle: 'This phone is no longer a guardian',
    replacedBody: 'The vault now uses another phone. You can erase this one.',
    replacedAction: 'Remove this vault from this phone',
    loading: 'Reading the vault from the network',
    queueFailedTitle: "Couldn't read the queue",
    queueFailedBody:
      'Vigil could not prove the waiting withdrawals against the network. Try again.',
    offlineTitle: "You're offline",
    offlineBody: 'Stopping a withdrawal needs a connection. Connect and try again.',
    lowGasTitle: 'Running low on gas',
    lowGasBody: (n: number) =>
      `This phone can stop about ${String(n)} more withdrawals. Top it up from the main phone.`,
    noGasTitle: 'Not enough gas to stop this',
    noGasBody: 'Top up this phone from the main phone, then try again.',
    noticeTitle: 'Not stopped',
    noSend: "Don't send money to this phone.",
    more: 'More',
    lock: 'Lock now',
    refresh: 'Refresh',
    stopped: (amount: string, to: string) => `${amount} to ${to} won't go out.`,
    stoppedEarlier: (n: number) =>
      n === 1
        ? '1 earlier withdrawal was stopped too.'
        : `${String(n)} earlier withdrawals were stopped too.`,
    stoppedAll: (n: number) =>
      n === 1 ? '1 withdrawal was stopped.' : `${String(n)} withdrawals were stopped.`,
    stoppedTitle: 'Withdrawal stopped',
    executedFirst: 'It went out before the stop arrived. Check the vault on the main phone.',
    reverted:
      "The stop didn't go through. Nothing was sent again. Look at the vault and try again.",
    failed: "Couldn't stop it. Try again.",
    cancelled: 'Nothing was stopped.',
    locked: 'Unlock Vigil and try again.',
    blocked: 'Vigil refused to sign this.',
    restoreAction: 'Scan the vault code',
    restoreTitle: 'Find your vault',
    restoreBody:
      'On the main phone open Vault and show its vault code. Scan it here and Vigil checks the vault on the network.',
    restoreChecking: 'Checking the vault on the network',
    restoreNotVaultTitle: "This isn't a vault of this phone",
    restoreNotVaultBody:
      'The network does not show this phone as one of the two keys of that vault. Check the code on the main phone and try again.',
    restoreUnreadableTitle: "Couldn't check the vault",
    restoreUnreadableBody:
      'The network did not answer the same way twice. Nothing was saved. Try again.',
    restoreDeclinedTitle: 'Nothing was saved',
    restoreDeclinedBody:
      "You didn't confirm the main phone's address, so this phone does not watch the vault.",
    restoreFullTitle: 'This phone watches as many vaults as it can',
    restoreFullBody: 'Forget one of them first, then scan this code again.',
    restoreRefusedTitle: 'Vigil refused this vault',
    restoreRefusedBody:
      'It does not match what the network shows. Nothing was saved. Ask the main phone to show its code again.',
    restoreDone: 'This phone guards the vault again',
    restoreDoneBody:
      'It can stop withdrawals now. To release one early, pair with the main phone again.',
    forgetAction: 'Forget this vault',
    lostTitle: "Without the guardian you can't cancel",
    lostBody:
      'Only the guardian can stop a withdrawal. You can still withdraw everything through the delay to a new vault. Restoring the guardian from its recovery phrase is easier.',
  },
  common: {
    retry: 'Try again',
    close: 'Close',
    done: 'Done',
    offline: 'Offline',
    unreachable: 'Unreachable',
    loading: 'Loading',
    network: 'Network',
    asset: 'Asset',
    priceRange: 'Price range',
  },
  signing: {
    intentTitle: 'What are you trying to do?',
    intentBody: (domain: string) =>
      `Tell Vigil what you expect from ${domain}. It compares your answer with what the request really does.`,
    intentContinue: 'Continue',
    intentCancel: 'Reject request',
    fieldAsset: 'Token',
    fieldRecipient: 'To',
    fieldAmount: 'Amount',
    fieldSell: 'You give',
    fieldSellAmount: 'Amount you give',
    fieldBuy: 'You get',
    fieldBuyMin: 'At least (optional)',
    fieldApproveAmount: 'Limit (optional)',
    errors: {
      invalid: 'Enter a valid value.',
      'too-many-decimals': 'This token does not have that many decimal places.',
      missing: 'Choose a token.',
      'same-asset': 'Pick two different tokens.',
    },
    signInNote: 'Signing in proves you own this account. It should not move any funds.',
    notSureNote: 'Vigil will still check the request and show what it does.',
    limitTitle: 'Limit this approval?',
    limitBody: (domain: string, symbol: string | null) =>
      `${domain} asked for unlimited access to ${symbol === null ? 'this token' : `your ${symbol}`}. You can allow only what you need.`,
    limitExact: 'Exact amount',
    limitUnlimited: 'Unlimited',
    limitAmount: 'Amount',
    limitUseBalance: 'Use my balance',
    limitUnlimitedTitle: 'Unlimited access',
    limitUnlimitedWarning:
      'Unlimited access stays until you revoke it. Anyone who controls this contract can spend your whole balance.',
    limitTooLarge: 'That is still far more than anyone needs to spend. Enter a smaller amount.',
    limitNoDecimals: "Vigil couldn't read this token's decimals, so it can't limit the amount.",
    limitContinue: 'Continue',
    mismatchTitle: "Doesn't match",
    mismatchBody: (domain: string) =>
      `The request from ${domain} does something different from your answer. Nothing was signed.`,
    mismatchChange: 'Change my answer',
    mismatchClose: 'Reject request',
    changedTitle: 'A contract changed',
    changedBody:
      'A contract in this request was upgraded after Vigil checked it. Nothing was sent. Try again to get a fresh check.',
    changedClose: 'Got it',
  },
  reasons: {
    eth_sign_unsupported: {
      title: 'Vigil never signs eth_sign',
      body: 'This kind of signature can approve anything without showing what. Ask the app for a normal transaction or message.',
    },
    binary_message: {
      title: "This message can't be read",
      body: "It's raw data, not text, so there's no way to know what you'd agree to. Vigil won't sign it.",
    },
    hash_shaped_message: {
      title: "This message can't be read",
      body: "It looks like a hash, so there's no way to know what it stands for. Vigil won't sign it.",
    },
    empty_message: {
      title: 'This message is empty',
      body: "There is nothing to read, so Vigil won't sign it.",
    },
    unsupported_typed_data: {
      title: "Vigil can't read this signature",
      body: "It's a type Vigil doesn't explain yet. Vigil won't sign what it can't explain.",
    },
    domain_chain_mismatch: {
      title: 'Wrong network',
      body: "This signature is for a different network than the one you're on. Vigil won't sign it.",
    },
    domain_incomplete: {
      title: 'Missing details',
      body: "The signature doesn't say which network or contract it's for, so it could be reused elsewhere. Vigil won't sign it.",
    },
    domain_unexpected_field: {
      title: 'Unexpected details',
      body: "The signature carries extra fields that don't belong to its type, so it can't be read reliably. Vigil won't sign it.",
    },
    chain_id_mismatch: {
      title: 'Wrong network',
      body: "This transaction is for a different network than the request said. Vigil won't sign it.",
    },
    unknown_chain: {
      title: 'Network not supported',
      body: "Vigil doesn't know this network, so it can't check the request.",
    },
    pre_eip155: {
      title: 'Old transaction format',
      body: 'This transaction can be replayed on other networks. Ask the app to use a current format.',
    },
    eip7702_not_allowed: {
      title: "Account delegation isn't allowed",
      body: 'This would hand control of your account to another contract. Vigil blocks it.',
    },
    unsupported_transaction_type: {
      title: 'Transaction type not supported',
      body: "Vigil can't read this kind of transaction, so it won't sign it.",
    },
    safe_delegatecall: {
      title: 'Unsafe call',
      body: "This would let another contract run with your account's authority. Vigil blocks it.",
    },
    malformed_input: {
      title: "This can't be read",
      body: "The data is malformed, so there's no way to know what you'd agree to. Vigil won't sign it.",
    },
    input_too_large: {
      title: 'This is too large to check',
      body: "Vigil can't read something this big, so it won't sign it.",
    },
    typed_data_disabled: {
      title: 'Typed-data signing is off',
      body: 'This kind of signature is turned off in this version of Vigil.',
    },
    invalid_uri: { title: "This link isn't valid", body: "Vigil can't use it." },
    scheme_not_allowed: {
      title: "This link type isn't allowed",
      body: 'Vigil only opens links it knows how to check.',
    },
    request_expired: { title: 'This request has expired', body: 'Ask the app for a new one.' },
    reserved_name: { title: 'This name is reserved', body: 'Choose a different name.' },
    spender_is_eoa: {
      title: 'This is a regular wallet, not an app',
      body: 'Approving it would let a person spend your tokens. Vigil blocks it.',
    },
    hidden_transfer: {
      title: 'Extra transfer hidden inside',
      body: "This also moves funds that aren't shown in the request. Vigil blocks it.",
    },
    order_no_payment: {
      title: "You'd get nothing",
      body: 'This order gives away your assets and pays you nothing. Vigil blocks it.',
    },
    verifying_contract_lookalike: {
      title: 'Look-alike contract',
      body: "This address imitates a well-known contract but isn't it. Vigil blocks it.",
    },
    safe_admin_call: {
      title: 'This changes who controls a Safe',
      body: "Vigil blocks changes to a Safe's owners or settings from a request like this.",
    },
    delay_config_change: {
      title: 'This weakens a safeguard',
      body: 'It changes the delay or limits that protect an account. Vigil blocks it.',
    },
    fee_absurd: {
      title: 'The fee is far too high',
      body: 'This would cost much more than the network needs. Vigil blocks it.',
    },
    gas_limit_absurd: {
      title: 'The gas limit is far too high',
      body: 'This could cost much more than it should. Vigil blocks it.',
    },
    nested_too_deep: {
      title: 'Too many steps inside',
      body: "Vigil can't check requests nested this deeply, so it blocks it.",
    },
    non_canonical_calldata: {
      title: 'Unusually written request',
      body: 'This is written in a way only some older contracts accept, and it can do more than it looks like. Vigil blocks it.',
    },
    overlay_detected: {
      title: 'Another app is drawing over Vigil',
      body: 'Close it, or turn off screen overlays for it in Settings, then try again.',
    },
    implementation_changed: {
      title: 'This contract changed just now',
      body: 'Its code was swapped after Vigil checked it. Vigil blocks it. Nothing was signed.',
    },
    intent_mismatch: {
      title: "This isn't what you said",
      body: 'The request does something different from your answer. Signing is blocked.',
    },
    phishing_domain: {
      title: 'Reported website',
      body: 'This site is on a published scam list. Vigil blocks it.',
    },
    phishing_address: {
      title: 'Reported address',
      body: 'This address is on a published scam list. Vigil blocks it.',
    },
    hack_flag_red: {
      title: 'Reported as hacked',
      body: 'This contract has been reported as hacked. Vigil blocks it.',
    },
    too_many_parties: {
      title: 'Too many addresses',
      body: 'This involves more addresses than Vigil can check before you sign. Vigil blocks it.',
    },
    permit2_nonce_unverified: {
      title: 'Permit is not the current one',
      body: "This permit isn't the one Permit2 would accept now, or Vigil couldn't check it. Vigil blocks it.",
    },
    unlimited_approval: {
      title: 'Unlimited access',
      body: 'This lets the spender use all of this token, now and later, without asking again.',
    },
    far_expiry: {
      title: 'This lasts a long time',
      body: 'It stays valid for longer than 30 days. Prefer a shorter one.',
    },
    approval_for_all: {
      title: 'Access to every item',
      body: 'This lets the spender move every token you hold in this collection.',
    },
    no_slippage_protection: {
      title: 'No price protection',
      body: 'You could get much less than expected if the price moves.',
    },
    recipient_not_sender: {
      title: 'Goes to someone else',
      body: 'The result of this request goes to an address other than yours.',
    },
    offchain_order: {
      title: 'Order that is filled later',
      body: 'Someone can complete this order at any time before it ends.',
    },
    contract_signature: {
      title: 'Contract signature',
      body: 'A smart contract account will check this signature, not only your address.',
    },
    intent_unsure: {
      title: "You weren't sure what this does",
      body: 'Vigil shows what the check found. Sign only if you started this.',
    },
    qr_function_call: {
      title: 'A contract call from a QR code',
      body: 'The code asks a contract to do something. Check the details before you go on.',
    },
    unknown_calldata: {
      title: "Part of this can't be read",
      body: "Vigil can't explain one of the steps. The result shown is what the check predicts.",
    },
    contract_creation: {
      title: 'This creates a contract',
      body: 'It deploys new code from your account. Only continue if you meant to.',
    },
    unknown_verifying_contract: {
      title: 'Unfamiliar contract',
      body: "Vigil doesn't recognise the contract that will use this signature.",
    },
    eip7702_delegation: {
      title: 'Account delegation',
      body: 'This lets a contract act for your account.',
    },
    eip7702_any_chain: {
      title: 'Delegation on every network',
      body: 'This delegation works on all networks, not only this one.',
    },
    unverified_contract: {
      title: "Its code isn't published",
      body: 'No one can read what this contract does.',
    },
    unknown_token_outflow: {
      title: "A token you didn't expect leaves",
      body: "This also sends a token that isn't on a list Vigil knows.",
    },
    spender_unknown: { title: "Vigil doesn't know this contract", body: 'Treat it as unknown.' },
    spender_young: { title: 'This contract is new', body: 'It was created less than 7 days ago.' },
    upgradeable_contract: {
      title: 'The owner can change its code',
      body: 'What it does today may not be what it does tomorrow.',
    },
    env_opcode_on_value_path: {
      title: 'Behaves differently over time',
      body: 'The result changes with the block number or time, so the prediction may not hold. Sign only if you trust it.',
    },
    hack_flag_caution: {
      title: 'Flagged contract',
      body: 'This contract has been flagged. Check before you rely on it.',
    },
    risk_incomplete: {
      title: "Couldn't fully check this contract",
      body: "A source Vigil uses didn't answer. Treat it as unknown.",
    },
    address_lookalike: {
      title: 'Looks like another address',
      body: "It starts and ends like one you know, but it isn't the same.",
    },
    clipboard_mismatch: {
      title: 'The address changed after you copied it',
      body: 'The address you pasted is not the one you copied in Vigil. Pick the one you meant.',
    },
    control_characters: {
      title: 'Hidden characters',
      body: "The text contains characters that can't be seen. They are shown as codes.",
    },
    url_in_text: {
      title: 'Contains a link',
      body: 'Links in a message are never opened by Vigil.',
    },
    idn_domain: {
      title: 'Unusual website name',
      body: 'It uses letters that can look like others. Check the address carefully.',
    },
    token_symbol_mismatch: {
      title: 'Not the real token',
      body: 'Its symbol matches a well-known token, but the contract is different.',
    },
    recipient_name_changed: {
      title: 'The name now points elsewhere',
      body: 'Last time, this name led to a different address.',
    },
    recipient_is_contract: {
      title: 'This is a contract',
      body: 'Sending to it may not work like sending to a person.',
    },
    recipient_delegated: {
      title: 'This account is delegated',
      body: 'Its owner handed control to a contract.',
    },
    sources_disagree: {
      title: 'Sources disagree',
      body: "Vigil's data sources gave different answers. Take extra care.",
    },
    replaces_pending: {
      title: 'Replaces a pending send',
      body: "This takes the place of a send that hasn't confirmed yet.",
    },
    dapp_domain_unconfirmed: {
      title: 'Website not confirmed',
      body: "Vigil couldn't confirm who this website is. The name shown is only what it claimed.",
    },
    intent_changed: {
      title: 'You changed your answer',
      body: "Your first answer didn't match this request. Is this what you meant?",
    },
    safe_refund_params: {
      title: 'Refund would pay someone else',
      body: "A refund would send the vault's money to another address. Vigil refuses it.",
    },
    vault_request_external: {
      title: 'Vault changes stay in Vigil',
      body: "An app asked for a signature on your vault. Vigil won't sign it.",
    },
    safe_not_paired: {
      title: 'Not your paired vault',
      body: "This isn't a request this phone can sign for its paired vault. Vigil refuses it.",
    },
    replacement_attempts: {
      title: 'Too many tries',
      body: 'This guardian change was signed too many times without finishing. Wait for the network to settle, then start again.',
    },
    account_reserved: {
      title: 'Kept for guarding',
      body: 'This account is kept for guarding a vault, so it signs nothing else. Vigil refuses it.',
    },
    not_vault_owner: {
      title: "Not this vault's owner",
      body: "Only the vault's owner account can sign for this vault. Vigil refuses it.",
    },
    vault_wrong_chain: {
      title: 'No vault on this network',
      body: 'This address has no vault here, so money sent to it may be lost. Vigil blocks it.',
    },
    delay_bypass: {
      title: 'Skips the waiting time',
      body: "This sends the vault's money now, without the delay. Only continue if you started it.",
    },
    vault_state_unverified: {
      title: 'Vault not checked',
      body: "Vigil couldn't read the vault from the network, so it can't confirm what it holds.",
    },
    guardian_topup_over_cap: {
      title: 'More than a guardian needs',
      body: "This is more than a guardian account needs. Funds sent there can't be moved back except as fees.",
    },
    contract_call: {
      title: 'Contract call',
      body: 'This asks a contract to do something. Vigil shows the predicted result.',
    },
    personal_message: {
      title: 'Signing a message',
      body: 'Signatures can log you in, and some sites use them to take action for you. Only sign if you started this.',
    },
    delta_mismatch: {
      title: "You'll lose more than you're sending",
      body: 'The check shows more leaving than arriving.',
    },
    verdict_unavailable: {
      title: "Couldn't check this",
      body: "Vigil's server didn't answer, so the request can't be compared with what you expected.",
    },
    simulation_failed: {
      title: "Couldn't simulate this",
      body: "Vigil couldn't predict what this does.",
    },
    simulation_reverted: {
      title: 'This will probably fail',
      body: "If you sign, you'll still pay the network fee.",
    },
  },
} as const;
