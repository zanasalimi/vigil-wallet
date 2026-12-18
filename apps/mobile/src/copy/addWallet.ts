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
