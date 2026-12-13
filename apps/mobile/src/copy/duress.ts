/** Duress setup and second wallet text. The second wallet screens read the same in both wallets, so they never name the decoy. */
export const duressCopy = {
  row: 'Duress PIN',
  rowSubtitle: 'A second PIN that opens a different wallet',
  explainerTitle: 'Duress PIN',
  explainerBody:
    'If someone makes you unlock Vigil, enter this PIN instead. It opens a separate wallet with its own balance. Nothing in it points to your main wallet.',
  explainerContinue: 'Continue',
  failedTitle: "Couldn't set this PIN",
  failedBody: 'Try a different one.',
  saved: 'Duress PIN saved',
  biometricsTitle: 'Your fingerprint opens your main wallet',
  biometricsBody:
    "If you're forced to use it, it opens the main wallet, not the decoy. You can use the decoy's PIN instead, or turn on biometrics inside the decoy.",
  biometricsKeep: 'Keep as it is',
  biometricsHow: 'How to use it for the decoy',
  biometricsHowBody:
    'Unlock with the duress PIN, open Settings and turn on biometrics there. It then opens that wallet.',
  screenTitle: 'Second wallet',
  screenRow: 'Second wallet',
  screenRowSubtitle: 'Fund it and check it looks lived in',
  unavailable: "Can't show this address",
  unavailableBody: 'Try again in a moment.',
  retry: 'Try again',
  receiveTitle: 'Receive on this wallet',
  receiveBody:
    'Fund it from an exchange or another wallet. Sending from your main wallet shows on the blockchain that the two are connected.',
  sendFromWallet: 'Send from this wallet',
  linkTitle: 'This links your wallets',
  linkBody: 'Anyone reading the blockchain can see that this money came from your main account.',
  linkChoose: 'Choose another way',
  linkSend: 'Send anyway',
  readyFunded: 'Funded',
  readyActivity: 'Has activity',
  readyAge: 'Funded more than 7 days ago',
  readyAdvice:
    "A wallet that was never used can look suspicious. Make a few small transactions while it's open.",
} as const;
