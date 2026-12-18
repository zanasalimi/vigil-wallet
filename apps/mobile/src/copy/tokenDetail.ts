/** Words on a token's page: the states the design draws, one place for all of them. */
export const tokenDetailCopy = {
  star: 'Watch',
  unstar: 'Stop watching',
  unlisted: {
    badge: 'Not on a known list',
    price: 'No price \u00b7 not listed where Vigil checks prices',
    bannerTitle: 'Only keep it if you know where it came from',
    bannerBody:
      "Anyone can make a token and call it anything. Tokens you didn't expect are often bait for scam sites.",
  },
  hidden: {
    badge: 'Hidden',
    bannerTitle: 'Hidden from Home',
    bannerBody: "It doesn't count in your balance or show in your token list.",
    toast: (symbol: string) => `${symbol} hidden from Home`,
    shownToast: (symbol: string) => `${symbol} is back on Home`,
  },
  added: {
    bannerTitle: (app: string) => `Added by ${app}`,
    bannerBody:
      'Kept under Hidden until you show it. Vigil never adds tokens to your balance on its own.',
    sub: (app: string, age: string) => `Added by ${app} ${age}`,
    remove: 'Remove',
    removedToast: (symbol: string) => `Removed ${symbol} from your list`,
  },
  zero: {
    title: (symbol: string, network: string) => `No ${symbol} on ${network} yet`,
    body: "Share your address to receive some. It's the same address on every network.",
  },
  offline: {
    bannerTitle: "You're offline",
    bannerBody: (age: string) =>
      `Balance and price are from ${age}. Sending waits until you're back.`,
    price: (fiat: string, age: string) => `${fiat} \u00b7 price from ${age}`,
  },
  missing: {
    title: "This token isn't in your list",
    body: "It may have been removed, or it lives on another network. Your other balances aren't affected.",
    back: 'Back to tokens',
  },
  hide: 'Hide',
  hideAgain: 'Hide again',
  showOnHome: 'Show on Home',
  receive: 'Receive',
  send: 'Send',
  approvals: 'Approvals',
  history: 'History',
  yourBalance: 'Your balance',
  statsHeading: 'Stats',
  // The price source returns charts only, so these four stay a dash rather than a guess.
  stats: {
    high24h: '24h high',
    low24h: '24h low',
    marketCap: 'Market cap',
    volume24h: '24h volume',
    circulating: 'Circulating',
    allTimeHigh: 'All-time high',
    unavailable: '—',
  },
  today: {
    hour: 'past hour',
    day: 'today',
    week: 'past week',
    month: 'past month',
    year: 'past year',
  },
  onNetwork: (name: string, network: string) => `${name} on ${network}`,
} as const;
