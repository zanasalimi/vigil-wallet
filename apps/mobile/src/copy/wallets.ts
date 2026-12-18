// Words the wallet menu, the wallet chip and the wallet notices say. Plain language: no account index, derivation or key slot here.

export type WalletKindWord = 'imported' | 'watch';

export const walletCopy = {
  menu: {
    label: 'Wallet menu',
    close: 'Close the wallet menu',
    switchWallet: (name: string) => `${name}, switch wallet`,
    switchedTo: (name: string) => `Switched to ${name}`,
    addOrImport: 'Add or import',
    addOrImportHint: 'Add a wallet, watch an address or import a key',
    explainer: 'One recovery phrase makes all your wallets. Watch any address without a key.',
  },
  vaultHome: {
    chip: 'Vault',
    chipHint: 'This is a vault, not a wallet',
    heroLabel: (name: string, total: string) => `${name}, vault, total balance ${total}`,
    tiles: { withdraw: 'Withdraw', receive: 'Receive', topUp: 'Top up', details: 'Details' },
    waitingTitle: (count: number) =>
      count === 1 ? '1 withdrawal waiting' : `${String(count)} withdrawals waiting`,
    waitingBody: (left: string) => `Ready in ${left}.`,
    readyNow: 'Ready to release.',
    openVault: 'Open vault',
    mismatchTitle: "This vault doesn't match",
    mismatchBody: "This vault doesn't match what was set up. Don't send funds to it.",
    withdrawOffline: 'Connect to the internet to start a withdrawal.',
    withdrawEmpty: 'Add funds to start a withdrawal.',
    receiveTitle: "This is your vault's address",
    receiveNote: (hours: number) => `Anything sent here waits ${String(hours)} h to leave.`,
    tokenNote: 'This is a vault. Start a withdrawal from the Vault tab.',
    activityEmpty: 'No withdrawals yet',
    activityEmptyBody: 'When you start a withdrawal, it waits here before it goes through.',
    activityWaiting: (to: string, left: string) => `To ${to} · ready in ${left}`,
    activityReady: (to: string) => `To ${to} · ready to release`,
  },
  watchOnlyLine: "This wallet is watch only. Vigil can't send, swap or receive for it.",
  kind: {
    imported: 'imported',
    watch: 'watch only',
  },
  approvalsWatch: {
    title: 'Watch only',
    message: "You can see what this wallet has approved. Vigil can't revoke for it.",
  },
  chip: {
    imported: 'Imported',
    watch: 'Watch only',
  },
  vault: {
    label: 'vault',
    delay: (hours: 24 | 48) => `${String(hours)}h delay`,
    setupNotFinished: 'Setup not finished',
    mismatch: "Doesn't match what was set up",
    chip: 'Vault',
  },
  amount: {
    notLoaded: 'Not loaded yet',
    updating: 'Updating...',
    couldNotLoad: "Couldn't load",
    ago: (amount: string, minutes: number) => `${amount} \u00b7 ${String(minutes)} min ago`,
  },
  row: {
    selected: 'selected',
    notSelected: 'not selected',
    /** "{name}, {kind words if any}, {amount}, selected" */
    wallet: (name: string, kind: string | null, amount: string, selected: boolean) =>
      [name, kind, amount, selected ? 'selected' : 'not selected']
        .filter((part): part is string => part !== null && part !== '')
        .join(', '),
    vault: (name: string, delay: string, amount: string, selected: boolean) =>
      [name, 'vault', delay, amount, selected ? 'selected' : 'not selected']
        .filter((part) => part !== '')
        .join(', '),
  },
  guardianNotice: {
    title: (name: string) => `${name} is now a guardian account`,
    body: "It's the key that guards a vault, so Vigil no longer shows it as a wallet. Leftover fees can be returned from Vault, under Guarding.",
    sessionsEnded: 'Apps connected to it were disconnected.',
    dismiss: 'Got it',
  },
  notices: {
    unreadable: {
      title: "Couldn't read your wallet list",
      body: 'Your keys are safe. Vigil is showing your first wallet only.',
      retry: 'Try again',
    },
    unlisted: {
      title: (count: number) =>
        count === 1 ? "An imported key isn't shown" : "Some imported keys aren't shown",
      body: (count: number, max: number) =>
        count === 1
          ? `This phone holds 1 imported key that doesn't fit in your ${String(max)} wallets. Nothing was deleted. Remove a wallet you don't use and it will appear.`
          : `This phone holds ${String(count)} imported keys that don't fit in your ${String(max)} wallets. Nothing was deleted. Remove a wallet you don't use and they will appear.`,
      action: 'Choose a wallet to remove',
      shownAgain: 'Imported wallets are shown again.',
    },
    discovery: {
      title: 'Looking for your other wallets',
      body: 'Vigil checks the first 16 wallets from your recovery phrase when it can reach the network.',
    },
    restore: {
      found: (count: number) => `Found ${String(count)} wallets from your recovery phrase.`,
      title: 'Vigil looked at your first 16 wallets',
      body: "Wallets made after those aren't found on their own. Their money is safe on the network. To reach one, import its private key.",
      dismiss: 'Got it',
    },
  },
} as const;
