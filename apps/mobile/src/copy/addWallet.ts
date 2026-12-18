// Words for adding a wallet: the chooser, the name step, watching an address and importing a key.
// Plain language: no derivation, account index or key slot here.

export const addWalletCopy = {
  title: 'Add or import',
  close: 'Close',
  back: 'Back',
  rowsLabel: 'Ways to add a wallet',
  rows: {
    create: {
      title: 'New wallet',
      line: "Made from your recovery phrase, so your phrase covers it. A wallet with no activity can't be found again after a restore.",
    },
    watch: {
      title: 'Watch an address',
      line: "See its balance and activity. Vigil can't send from it.",
    },
    import: {
      title: 'Import a private key',
      line: "For a wallet made somewhere else. Your recovery phrase doesn't cover it.",
    },
  },
  full: {
    title: (max: number) => `You have ${String(max)} wallets, the most this phone can hold.`,
    message: 'Remove one to add another.',
    sentence: (max: number) =>
      `You have ${String(max)} wallets, the most this phone can hold. Remove one to add another.`,
  },
  keysExhausted:
    "This phone can't make more wallets from your recovery phrase. You can still watch an address or import a key.",
  name: {
    title: 'Name your wallet',
    line: 'Only you see this name. It helps you tell your wallets apart.',
    label: 'Name',
    helper: 'Up to 24 characters. An emoji made of several parts counts as several.',
    submit: 'Add wallet',
    adding: 'Adding your wallet...',
    keepWaiting: 'Keep waiting',
    empty: 'Give your wallet a name.',
    tooLong: 'That name is too long. Use up to 24 characters.',
    taken: (name: string) => `You already have a wallet called ${name}. Choose another name.`,
    addressLike: "A name can't look like an address. Choose another name.",
  },
  failed: "Couldn't add the wallet. Nothing was changed. Try again.",
  unreadable: "Couldn't read your wallet list. Your keys are safe. Try again.",
  added: 'Wallet added',
  watch: {
    title: 'Watch an address',
    line: 'Type or paste an address, or a name like vitalik.eth. Vigil will show its balance and activity.',
    label: 'Address or name',
    helper: 'Paste an address, scan a code or type a name.',
    paste: 'Paste',
    scan: 'Scan a code',
    scanTitle: 'Scan an address',
    continue: 'Continue',
    checkTitle: 'Check the address',
    step: 'Step 2 of 2',
    cannotSend: "Vigil can't send from a watch-only wallet.",
    resolved: (name: string) =>
      `Resolved from ${name} just now. If that name moves to another owner later, this wallet stays on this address.`,
    offlineName: 'Names need a connection. Paste an address instead.',
    lookingUp: 'Looking up that name...',
    lookupStuck: "Couldn't look it up. Paste the address instead.",
    typo: "That address has a typo. Its capital letters don't match, so check every character.",
    invalid: "That isn't a valid address.",
    nameNotFound: "We couldn't find that name. Check the spelling.",
    alreadyWallet: "That's already one of your wallets.",
    alreadyWatching: "You're already watching that address.",
    ownAddress: "That address belongs to a key on this phone, so Vigil can't watch it.",
    added: (name: string) => `Watching ${name}`,
    defaultName: (n: number) => `Watched ${String(n)}`,
  },
  import: {
    title: 'Import a private key',
    keptHere: 'Vigil keeps this key on this phone only.',
    notCovered:
      "Your recovery phrase doesn't cover this wallet. Save a new backup file so it isn't lost with this phone.",
    control: 'Anyone who has this key controls this wallet. Enter it only here.',
    continue: 'Continue',
    cancel: 'Cancel',
    invalid: "That isn't a valid private key. It should be 64 characters, 0 to 9 and a to f.",
    keyHeld: 'That key is already in Vigil.',
    watchExists: "You're already watching that address. Remove it first, then import the key.",
    expired: 'That took too long, so Vigil forgot the key. Enter it again.',
    failed: "Couldn't import the key. Nothing was changed. Try again.",
    importing: 'Importing...',
    added: 'Wallet imported',
    defaultName: (n: number) => `Imported ${String(n)}`,
  },
} as const;

export const renameCopy = {
  title: 'Rename wallet',
  save: 'Save',
  cancel: 'Cancel',
  unchanged: 'Change the name to save.',
  saving: 'Saving...',
  saved: 'Name saved',
  failed: "Couldn't save the name. Nothing was changed. Try again.",
} as const;

export const removeCopy = {
  title: (name: string) => `Remove "${name}"?`,
  watchTitle: (name: string) => `Stop watching "${name}"?`,
  derived: "Only your recovery phrase can bring it back. Vigil can't.",
  imported: "Only its private key can bring it back. Vigil can't.",
  watch: 'It only stops showing in Vigil. You can add the address again any time.',
  sessions: (count: number) =>
    count === 1
      ? '1 connected app will be disconnected.'
      : `${String(count)} connected apps will be disconnected.`,
  holdsDerived: (balance: string) => `It holds ${balance}. That money stays there.`,
  holdsImported: (balance: string) =>
    `It holds ${balance}. Without its private key, that money can't be reached again.`,
  remove: 'Remove',
  removeAndKey: (name: string) => `Remove "${name}" and its key`,
  stopWatching: 'Stop watching',
  cancel: 'Cancel',
  removing: 'Removing...',
  failed: "Couldn't remove the wallet. Nothing was changed. Try again.",
  removed: 'Wallet removed',
  blocked: {
    ownsVault: (name: string, vault: string) =>
      `${name} owns ${vault}. It can't be removed while that vault exists.`,
    lastDerived: 'Keep at least one wallet from your recovery phrase.',
    pending: 'A transfer from this wallet is still pending. Try again after it confirms.',
  },
} as const;

export const detailCopy = {
  detailsFor: (name: string, kind: string | null) =>
    [name, kind, 'wallet details'].filter((part): part is string => part !== null).join(', '),
  copy: 'Copy',
  copyLabel: 'Copy address',
  copied: 'Address copied',
  receive: 'Receive',
  rows: {
    name: 'Name',
    type: 'Type',
    owns: 'Owns',
    apps: 'Connected apps',
  },
  type: {
    derived: 'From your recovery phrase',
    imported: 'Imported key',
    watch: 'Watch only',
  },
  apps: (count: number) => (count === 1 ? '1 app' : `${String(count)} apps`),
  importedNote: {
    title: 'Not covered by your recovery phrase',
    message: 'Keep your backup file up to date, or keep the private key safe somewhere else.',
  },
  watchNote: {
    title: 'Watch only',
    message:
      "Vigil can show this wallet but can't send from it, swap, or connect apps to it. It sends no alerts for it.",
  },
  remove: 'Remove wallet',
  stopWatching: 'Stop watching',
  unreadable: "Couldn't read your wallet list. Your keys are safe. Try again.",
} as const;

export const chooseCopy = {
  line: 'Choose the wallet to use.',
  removeLine: "Choose one you don't use. Its money stays where it is.",
  titles: {
    send: 'Send from which wallet?',
    connect: 'Connect which wallet?',
    owner: 'Which wallet owns this vault?',
    payer: 'Pay fees from',
    remove: 'Remove which wallet?',
  },
  notes: {
    watch: "Watch-only wallets can't be used here.",
    owner: 'Only wallets made from your recovery phrase can own a vault, and each owns one.',
    remove:
      "Wallets that own a vault, and your first wallet from your recovery phrase, can't be removed.",
  },
  cancel: 'Cancel',
  empty: {
    title: 'No wallet is free for a vault',
    room: 'Each wallet made from your recovery phrase already owns a vault. Add a new wallet, then set up the vault with it.',
    full: (max: number) =>
      `Each wallet made from your recovery phrase already owns a vault, and you have ${String(max)} wallets. Remove one you don't use to make room.`,
    exhausted:
      "This phone can't make more wallets from your recovery phrase, and each one it has already owns a vault.",
    add: 'Add a wallet',
    chooseRemove: 'Choose a wallet to remove',
  },
} as const;
