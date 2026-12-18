// Words Home, token detail and the token sheets say. Plain language: no gas, nonce or hex here.

export const homeCopy = {
  bell: (open: number) => (open === 0 ? 'Alerts' : `Alerts, ${String(open)} open`),
  scan: 'Scan a code',
  accountMenu: 'Account menu',
  closeMenu: 'Close the account menu',
  heroLabel: (total: string, change: string | null) =>
    change === null ? `Total balance ${total}` : `Total balance ${total}, ${change}`,
  testModeChip: 'Test mode',
  testFunds: 'Test money \u00b7 no real value',
  pricesUnavailable: 'Prices unavailable',
  pricesUnavailableNote: 'Balances show in tokens only.',
  pricesUnavailableRow: 'Price unavailable',
  testValue: 'Test',
  unpriced: (count: number) =>
    `Plus ${String(count)} token${count === 1 ? '' : 's'} without a price`,
  tabs: { label: 'Home view', tokens: 'Tokens', activity: 'Activity' },
  allNetworks: 'All',
  loading: { hero: 'Loading your balances', rows: 'Loading your tokens' },
  slow: {
    explain: 'Updating your balances...',
    stuck: 'Some balances are taking a while',
    keepWaiting: 'Keep waiting',
    tryAgain: 'Try again',
  },
  hiddenGroup: (count: number) => `Hidden, ${String(count)}`,
  hiddenLine:
    "Tokens you hid, and ones Vigil can't verify. Tokens you didn't add yourself can be fake.",
  hiddenRowNotOnList: "Vigil can't verify this token",
  hiddenRowCopy: (symbol: string) => `Not the real ${symbol}`,
  hiddenByYou: 'Hidden by you',
  holdShow: 'Show this token',
  holdHide: 'Hide this token',
  banners: {
    backup: {
      title: 'Back up your wallet',
      message: 'Takes a minute. Do it before you receive funds.',
      action: 'Back up now',
    },
    mainnet: (network: string) => ({
      title: `You're on ${network}`,
      message: 'Transactions use real money.',
    }),
    approvals: (count: number) => ({
      title: count === 1 ? '1 approval needs a look' : `${String(count)} approvals need a look`,
      message: 'Some apps can still spend your tokens.',
      action: 'Review',
    }),
    unreachable: (network: string) => ({
      title: `Can't reach ${network}`,
      message: 'Balances for it may be out of date. Try again.',
      action: 'Try again',
    }),
    delayNote: {
      title: 'Alerts can take about 20 seconds',
      message: 'On iPhone, vault and alert news arrives when Vigil checks in, not instantly.',
    },
    offline: (since: string | null) => ({
      title: "You're offline",
      message:
        since === null
          ? "Sending waits until you're back."
          : `Balances are from ${since}. Sending waits until you're back.`,
    }),
    checking: 'Checking...',
  },
} as const;

export const tokenCopy = {
  visibility: {
    showTitle: 'Show this token?',
    showBody: (symbol: string) =>
      `${symbol} isn't on a list Vigil knows. Anyone can create a token with any name, so check it before you trust it.`,
    showAction: 'Show on Home',
    keepHidden: 'Keep hidden',
    hideTitle: 'Hide this token?',
    hideBody: 'It moves to Hidden. You can show it again any time.',
    hideAction: 'Hide',
    cancel: 'Cancel',
  },
  detail: {
    unlistedTitle: 'Not on a known list',
    unlistedBody: 'Check the contract before you send or approve anything.',
    hiddenLine: 'Hidden from Home',
    showOnHome: 'Show on Home',
    hideAgain: 'Hide again',
    hideToken: 'Hide token',
    noBalance: (symbol: string) => `You don't hold any ${symbol}.`,
    send: 'Send',
    receive: 'Receive',
    details: 'Details',
    network: 'Network',
    contract: 'Contract',
    listStatus: 'List',
    listed: (list: string) => `On the ${list} list`,
    notListed: 'Not on a known list',
    copyContract: 'Copy contract address',
    contractCopied: 'Contract address copied',
    balance: 'Your balance',
    transactions: 'Transactions',
    noPrice: 'No price on test networks',
    priceError: "Couldn't load the price. Try again.",
    priceSlow: 'Getting the latest price...',
    priceStuck: 'The price is taking a while.',
    tryAgain: 'Try again',
    priceAge: (age: string) => `Price from ${age}`,
    offlineSend: 'Connect to the internet to send.',
    missingScreenTitle: 'Token',
    missingTitle: "That token isn't in your list",
    missingBody: 'It may have been removed. Go back and pick it again.',
    backToHome: 'Back to Home',
    noHistory: 'No price history for this token.',
    ranges: { hour: '1H', day: '1D', week: '1W', month: '1M', year: '1Y' },
    chartLabel: (symbol: string, range: string) => `${symbol} price, ${range}`,
    lists: { uniswap: 'Uniswap', 'vigil-testnet': 'Vigil testnet' },
    priceRange: 'Price range',
  },
  add: {
    title: (symbol: string) => `Add ${symbol} as hidden?`,
    body: (app: string) =>
      `${app} wants Vigil to list this token. It starts in Hidden until you choose to show it.`,
    action: 'Add to Hidden',
    cancel: 'Cancel',
    name: 'Name',
    symbol: 'Symbol',
    network: 'Network',
    contract: 'Contract',
    unverified: "Can't verify this token",
    unverifiedBody: 'Anyone can create a token with any name. Check it before you trust it.',
    checking: 'Checking the token...',
    keepWaiting: 'Keep waiting',
    error: "Couldn't add the token. Try again.",
    notAToken: (network: string) => `This doesn't look like a token on ${network}.`,
    offline: 'Connect to the internet to add a token.',
  },
} as const;

export const tokensCopy = {
  title: 'Tokens',
  search: 'Search tokens',
  searchPlaceholder: 'Search by name or symbol',
  chipsLabel: 'Network',
  all: 'All',
  noMatch: 'No tokens match that.',
} as const;
