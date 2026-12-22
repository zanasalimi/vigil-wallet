/** The backup page and the erase pages. Where the kit draws them its words are used as drawn. */
export const backupCopy = {
  title: 'Backup',
  hero: {
    ok: 'Your wallet is backed up',
    none: 'Not backed up yet',
    noneLine: 'A lost phone means lost funds. It takes a minute.',
    failed: "Backup file didn't save",
    failedLine: 'Your words on paper still bring your wallet back',
    both: (words: string, file: string) => `Words written down ${words} · file saved ${file}`,
    fileOnly: (file: string) => `File saved ${file}`,
    // Said when one way back is in place and another is not, so the hero never reads "backed up"
    // above a row that says "not saved yet".
    partial: 'Partly backed up',
    todoLine: (items: string) => `Still to do: ${items}`,
    todo: {
      words: 'write down your wallet words',
      file: 'save the backup file',
      fileStale: 'update the backup file',
      guardian: 'write down the guardian words',
    },
  },
  banners: {
    failed: {
      title: "Backup file didn't save",
      message:
        'Choose another place and try again. Your words on paper still bring your wallet back.',
    },
    offline: {
      title: "You're offline",
      message:
        'Nothing here needs a connection. You can still write down your words or save a file.',
    },
  },
  sections: { words: 'Wallet words', file: 'Backup file', guardian: 'Guardian words' },
  words: {
    row: 'Wallet words on paper',
    done: (when: string) => `Written down ${when}`,
    imported: 'Typed in when you restored',
    missing: 'Not written down yet',
    badgeDone: 'Backed up',
    badgeMissing: 'Not backed up',
  },
  file: {
    row: 'Encrypted backup file',
    saved: (when: string) => `Holds your wallet words only · saved ${when}`,
    none: 'Holds your wallet words only · not saved yet',
    stale: 'Needs updating · a wallet changed since you saved it',
    failed: (when: string) => `Couldn't save on ${when} · choose another place`,
    button: { idle: 'Save', stale: 'Back up now', busy: 'Saving', done: 'Saved', error: 'Failed' },
  },
  guardian: {
    row: 'Guardian words on paper',
    done: 'Backed up',
    missing: 'Not backed up',
    // This phone guards no vault, so the banner above does not count these words as a gap either.
    notNeeded: 'Not needed yet',
    ok: (when: string) => `Paper only, never in the file · written down ${when}`,
    needed: (names: string) => `Paper only. If this phone is lost, ${names} need a new guardian`,
    notYet: 'Paper only, never in the file · not written down yet',
    ownersFallback: 'the people whose vaults you guard',
  },
  separate:
    "Wallet words and guardian words are two separate sets. The backup file is locked with a password only you know, and Vigil can't read it or reset that password.",
  opening: 'Opening your words...',
  stuck: 'This is taking longer than usual.',
  keepWaiting: 'Keep waiting',
} as const;

export const eraseCopy = {
  title: 'Erase wallet',
  // It wipes every wallet and the guardian keys, so the line names none of them.
  intro: "This removes Vigil from this phone, with everything in it. Here's what that means:",
  rows: {
    keys: 'Your keys are deleted from this phone',
    money: 'Your money stays on the blockchain. Your 12 words or your backup file bring it back.',
    guardian: (names: string) =>
      `You stop guarding ${names} vaults until you restore your guardian words. They'll be told.`,
    vault: 'Your vault keeps its money. Restore to reach it again.',
    imported: (count: number | null) =>
      count === null
        ? "Imported keys: Vigil can't check them now. Only their private keys or a newer backup file bring them back."
        : `${String(count)} imported ${count === 1 ? 'key' : 'keys'}: only their private keys or a newer backup file bring them back`,
    guardianWords:
      "Your guardian words aren't written down yet. Without them you can't guard those vaults again.",
  },
  status: {
    ok: 'Backed up',
    okLine: (words: boolean, file: string | null) =>
      [words ? 'Words on paper' : null, file === null ? null : `file saved ${file}`]
        .filter((part): part is string => part !== null)
        .join(' · '),
    partial: 'Not fully backed up',
    partialLine: 'Your words or file do not cover everything on this phone. See the lines above.',
    none: 'Not backed up',
    noneLine: (amount: string | null) =>
      amount === null
        ? "Erasing now loses this wallet's money for good. Nobody can bring it back, including us."
        : `Erasing now loses ${amount} for good. Nobody can bring it back, including us.`,
  },
  erase: 'Erase wallet',
  backUpFirst: 'Back up first',
  eraseAnyway: 'Erase anyway',
  dialog: {
    backed: {
      title: 'Erase Vigil from this phone?',
      body: 'You can bring it back with your 12 words or your backup file and its password.',
      confirm: 'Erase',
      cancel: 'Cancel',
    },
    partial: {
      title: 'Erase without a full backup?',
      body: "Some keys on this phone can't be brought back. This can't be undone.",
      confirm: 'Erase anyway',
      cancel: 'Back up first',
    },
    none: {
      title: 'Erase without a backup?',
      body: (amount: string | null) =>
        amount === null
          ? "This wallet's money will be lost. This can't be undone."
          : `${amount} will be lost. This can't be undone.`,
      confirm: 'Erase anyway',
      cancel: 'Back up first',
    },
  },
  erasing: 'Erasing Vigil...',
  stuck: 'This is taking longer than usual.',
  keepWaiting: 'Keep waiting',
  failed: "Couldn't erase Vigil. Try again.",
  done: {
    title: 'Wallet erased',
    body: 'Nothing of your wallet is left on this phone. Restore it any time with your backup.',
    action: 'Set up Vigil',
  },
} as const;

/** The backup file's password page. The strength words are the design's, by score 0 to 4. */
export const backupPasswordCopy = {
  title: 'Make a backup password',
  body: "You'll need this password to open the file. Vigil can't recover it. Guardian words are kept on paper, never in the file.",
  strength: [
    'Use at least 10 characters',
    'Too easy to guess',
    'Getting there',
    'Strong',
    'Very strong',
  ],
  /** The score from which Save wakes, as in the design: "Strong". */
  saveFrom: 3,
  save: {
    idle: 'Save backup file',
    busy: 'Saving',
    done: 'Backup file saved',
    error: "Couldn't save",
  },
} as const;
