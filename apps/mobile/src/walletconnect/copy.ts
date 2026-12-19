import { chainName, knownChainName } from './chains';
import type { ProposalFinding } from './proposal';
import type { RefusalCode, ToastCode } from './requests';

export interface FindingCopy {
  title: string;
  detail?: string;
}

/** What each finding says on the connect screen. Dapp-supplied values are passed in already sanitised. */
export function findingCopy(finding: ProposalFinding, host: string): FindingCopy {
  switch (finding.kind) {
    case 'verify_valid':
      return { title: 'Domain confirmed by WalletConnect' };
    case 'verify_unknown':
      return { title: "Couldn't confirm the domain. The request may not come from this site." };
    case 'verify_invalid':
      return {
        title: `This request didn't come from ${host}. Someone may be pretending to be it.`,
      };
    case 'verify_scam':
    case 'phishing':
      return {
        title: 'Known phishing site',
        detail: `${host} is on a phishing list. Vigil won't connect to it.`,
      };
    case 'lists_stale':
      return { title: "Phishing lists are out of date. This site couldn't be fully checked." };
    case 'lists_unavailable':
      return { title: "Phishing lists aren't available. This site couldn't be checked." };
    case 'lookalike':
      return {
        title: `This looks like ${finding.known}, but it's ${host}. Check the address in your browser.`,
      };
    case 'claims_known_dapp':
      return {
        title: `This site says it is ${finding.known}, but nothing confirms it. Do not connect unless you typed ${finding.known} yourself.`,
      };
    case 'insecure_origin':
      return { title: "This site doesn't use a secure connection." };
    case 'idn_domain':
      return { title: 'The address uses letters that can look like other letters.' };
    case 'reserved_name':
      return { title: "This app uses a name it isn't allowed to use. Vigil won't connect to it." };
    case 'chain_unknown':
      return { title: "This app needs a network Vigil doesn't support." };
    case 'chain_other_mode':
      return {
        title: `This app needs ${chainName(finding.chainId)}, a mainnet. Turn on mainnet in Settings, then connect again.`,
      };
    case 'unsupported_namespace':
      return { title: "This app asks for something Vigil doesn't support." };
    case 'no_signing_account':
      return { title: 'You need an account that can sign before connecting an app.' };
    case 'invalid_origin':
      return { title: "This app didn't give a web address Vigil can check." };
  }
}

export const permissions = [
  { icon: 'eye', text: 'See your address and balances' },
  { icon: 'send', text: 'Ask you to approve transactions' },
  { icon: 'blocked', text: 'Never move funds without asking' },
] as const;

export const watchAssetCopy = {
  title: (symbol: string) => `Add ${symbol}?`,
  titleHidden: (symbol: string) => `Add ${symbol} as hidden?`,
  body: (domain: string, symbol: string) => `${domain} wants to add ${symbol} to your list.`,
  bodyHidden: (domain: string, symbol: string) =>
    `${domain} wants to add ${symbol} to your list. It isn't on a token list Vigil trusts, so it stays under Hidden until you choose to show it.`,
  mismatch: (domain: string, claimed: string, listed: string) =>
    `${domain} calls this token “${claimed}”, but the token list calls it “${listed}”. It will be listed as ${listed}.`,
  notNow: 'Not now',
  add: 'Add',
  addHidden: 'Add as hidden',
  token: 'Token',
  tokenName: (name: string, symbol: string) => `${name} (${symbol})`,
  network: 'Network',
  contract: 'Contract',
} as const;

/** The one way out of a refusal: there is nothing to confirm. */
export const refusalDismiss = 'Close';

/** What the blocked banner under a refusal says; nothing was signed, and the sheet says so. */
export const refusalBlocked = {
  title: 'Signing is blocked',
  body: "Vigil won't sign this. Nothing was signed.",
} as const;

export const refusalFacts = {
  app: 'App',
  from: 'From',
  network: 'Network',
  notSupported: 'Not one Vigil supports',
  asked: 'Asked to sign',
} as const;

export interface RefusalCopy {
  title: string;
  message: string;
}

export function refusalCopy(code: RefusalCode, domain: string, chainId?: number): RefusalCopy {
  switch (code) {
    case 'eth_sign_refused':
      return {
        title: 'Vigil never signs eth_sign',
        message:
          'This kind of signature can approve anything without showing what. Ask the app for a normal transaction or message.',
      };
    case 'old_typed_data_refused':
      return {
        title: "Vigil can't read this signature",
        message:
          "This older kind of typed-data signature can't say what each field means. Ask the app for a current one. Vigil won't sign what it can't explain.",
      };
    case 'chain_unsupported':
      return {
        title: 'Network not supported',
        message: "Vigil doesn't know this network, so it can't check the request.",
      };
    case 'mainnet_off':
      return {
        title: 'Turn on mainnet first',
        message: `This app needs ${
          chainId === undefined ? 'a mainnet' : `${chainName(chainId)}, a mainnet`
        }. Turn on mainnet in Settings, then connect again.`,
      };
    case 'account_not_connected':
      return {
        title: 'Account not connected',
        message: "The app asked to use an account that isn't connected. Nothing was signed.",
      };
    case 'contract_creation_refused':
      return {
        title: "Contracts can't be deployed",
        message: "Vigil doesn't deploy contracts. Nothing was signed.",
      };
    case 'chain_mismatch':
      return {
        title: 'Network mismatch',
        message: `${domain} sent a transaction for a different network than the one it asked on. Nothing was signed.`,
      };
    case 'method_unsupported':
      return {
        title: 'Request not supported',
        message: `${domain} asked for something Vigil doesn't support. Nothing was signed.`,
      };
    case 'chain_not_in_session':
      return {
        title: 'Network not connected',
        message: `${domain} asked to add ${
          (chainId === undefined ? null : knownChainName(chainId)) ?? 'a network'
        } to its connection. Disconnect it and connect again to choose networks. Nothing changed.`,
      };
    case 'request_invalid':
      return {
        title: "Vigil can't read this request",
        message: `${domain} sent a request that is incomplete or too large. Nothing was signed.`,
      };
    case 'network_unreachable':
      return {
        title: "Can't check the network",
        message:
          "Vigil couldn't get a reliable answer from the network, so it can't show this request for signing. Nothing was signed. Check your connection and ask the app to try again.",
      };
    case 'would_fail':
      return {
        title: 'This transaction would fail',
        message: `The network says this transaction from ${domain} would fail, for example because your balance is too low. Vigil can't show a failing transaction for signing. Nothing was signed.`,
      };
    case 'limit_failed':
      return {
        title: "Couldn't limit this approval",
        message: `Vigil couldn't set the amount you chose for the request from ${domain}. Nothing was signed. Ask the app to try again, or choose a smaller amount.`,
      };
    case 'signing_unavailable':
      return {
        title: "Can't sign right now",
        message: "Vigil couldn't reach the signer for this request. Nothing was signed. Try again.",
      };
    case 'send_failed':
      return {
        title: "Couldn't send the transaction",
        message:
          "Vigil couldn't confirm that the network received the signed transaction. Check your history before trying again, so it isn't sent twice.",
      };
    case 'request_failed':
      return {
        title: 'Request stopped',
        message: `Something went wrong with the request from ${domain}. Nothing was signed.`,
      };
    case 'site_flagged':
      return {
        title: 'Site disconnected',
        message: `${domain} is now flagged as unsafe, so Vigil disconnected it. Nothing was signed.`,
      };
  }
}

/** The island that closes a granted approval, as the kit words it. */
export const approvedCopy = {
  caption: 'Approved',
  done: 'Done',
  detail: (domain: string, amount: string | null) =>
    amount === null ? domain : `${domain} · ${amount}`,
  upTo: (amount: string, symbol: string) => `up to ${amount} ${symbol}`,
  noLimit: (symbol: string) => `no limit on ${symbol}`,
} as const;

export function toastCopy(code: ToastCode, domain: string, detail?: string): string {
  switch (code) {
    case 'session_connected':
      return `Connected to ${domain}`;
    case 'connect_failed':
      return `Couldn't connect to ${domain}. Nothing was shared. Try again.`;
    case 'session_disconnected':
      return `${domain} disconnected`;
    case 'network_switched':
      return `Switched to ${detail ?? 'a new network'} for ${domain}`;
    case 'request_expired':
      return `That request has expired. Ask ${domain} to send it again.`;
    case 'request_timed_out':
      return `A request from ${domain} timed out waiting for the network. Nothing was signed.`;
    case 'request_rate_limited':
      return `${domain} is sending too many requests. Some were declined.`;
  }
}

export function disconnectFailedCopy(domain?: string): string {
  return `Couldn't disconnect ${domain ?? 'your apps'}. Check your connection and try again.`;
}

/**
 * One entry per declined request. Sites only, never addresses: the notice is read on a screen
 * others may see.
 */
export function lockNoticeCopy(requestDomains: readonly string[], unnamed = 0): string {
  if (unnamed > 0) {
    const total = requestDomains.length + unnamed;
    return total === 1
      ? 'A request was declined because the app locked.'
      : `${String(total)} requests were declined because the app locked.`;
  }
  const [first, second] = [...new Set(requestDomains)];
  const sites = new Set(requestDomains).size;
  if (first === undefined) return '';
  if (second === undefined) {
    return requestDomains.length === 1
      ? `A request from ${first} was declined because the app locked.`
      : `${String(requestDomains.length)} requests from ${first} were declined because the app locked.`;
  }
  if (sites === 2) {
    return `Requests from ${first} and ${second} were declined because the app locked.`;
  }
  return `Requests from ${String(sites)} sites were declined because the app locked.`;
}

export const pairingFailureCopy = {
  invalid_link: "This isn't a WalletConnect code Vigil can use.",
  dapp_no_response: "The app didn't respond. Refresh its code and scan again.",
  offline: "You're offline. Connect to the internet and scan again.",
  relay_unreachable: "Can't reach WalletConnect right now. Try again in a minute.",
  not_started: "Can't reach WalletConnect right now. Try again in a minute.",
  chain_unsupported:
    "WalletConnect isn't set up in this build, so Vigil can't connect to apps yet.",
} as const;

/** Words of the connected apps screen and its dialogs. */
export const appsCopy = {
  title: 'Connected apps',
  back: 'Back',
  scan: 'Scan a code',
  note: 'Connected apps can see your address and ask you to sign. They can never move money without you.',
  emptyTitle: 'No apps connected',
  emptyBody: 'Connect Vigil to a site by scanning its WalletConnect code.',
  errorBody: "Couldn't load connections. Try again.",
  retry: 'Try again',
  offline: "Offline. Apps can't reach you until you're back.",
  reconnecting: 'Reconnecting...',
  loading: 'Loading your connected apps',
  lastUsed: (age: string) => age,
  disconnectAll: 'Disconnect all',
  disconnectedCaption: 'Disconnected',
  undo: 'Undo',
  disconnectRow: (app: string) => `Disconnect ${app}`,
  cancel: 'Cancel',
  disconnecting: 'Disconnecting...',
  disconnectingStuck: 'Still disconnecting. Nothing else about the app changed.',
  keepWaiting: 'Keep waiting',
  tryAgain: 'Try again',
  stillWaiting: 'Still waiting',
  opening: (domain: string) => `Opening ${domain}\u2019s request`,
  checking: (domain: string) => `Checking ${domain}\u2019s request`,
  readyToReview: 'Ready to review',
  readyBody: 'The request is open. Check it before you sign.',
  decline: 'Cancel',
  waiting: (network: string | null) =>
    `Waiting for ${network ?? 'the network'} to answer. Nothing has been signed.`,
  waitingSlow: (network: string | null) =>
    `${network ?? 'The network'} is taking longer than usual`,
  waitingStuck: 'Nothing has been signed. Keep waiting, try again, or cancel.',
  all: {
    title: (wallet: string | null) =>
      wallet === null ? 'Disconnect all apps?' : `Disconnect all apps from ${wallet}?`,
    body: (wallet: string | null) =>
      `They won't see ${wallet === null ? 'your' : `${wallet}'s`} address or send requests until you connect again.`,
  },
  wallet: {
    chipLabel: (wallet: string) => `Apps for ${wallet}. Change wallet`,
    sheetTitle: 'Show apps for',
    unknown: 'Wallet unknown',
    count: (apps: number) =>
      apps === 0 ? 'No apps' : apps === 1 ? '1 app' : `${String(apps)} apps`,
    note: "Each app connects to one wallet and only sees that wallet's address.",
  },
} as const;

/** Words of the connect sheet. */
export const connectCopy = {
  changeAccountHint: 'Opens the list of wallets to connect',
  title: (app: string) => `${app} wants to connect`,
  intro:
    "It will see your address and balances and can ask you to sign. It can't move anything without your approval.",
  connect: 'Connect',
  holdToConnect: 'Hold to connect',
  connectVerb: 'connect',
  cancel: 'Cancel',
  close: 'Close',
  flagged: 'This app is flagged as unsafe.',
  offline: 'Connect to the internet to connect this app.',
  account: 'Account',
  network: 'Network',
  page: 'Connect',
  ok: 'OK',
  copies: (brand: string) => `Copies ${brand} · phishing`,
  unsupportedTitle: (app: string) => `${app} wants a network Vigil doesn't support`,
  unsupportedBody: (network: string | null) =>
    `${network === null ? 'It asked for a network Vigil does not know.' : `It asked for ${network}.`} Nothing was connected and nothing was shared.`,
  ableTo: 'It will be able to',
  verified: 'Verified domain',
  checking: 'Checking this app...',
  checkingStuck: 'Checking is taking longer than usual.',
  keepWaiting: 'Keep waiting',
  callsItself: (name: string) => `Calls itself \u201c${name}\u201d \u00b7 not verified`,
  /** The same fact as the start of a list line that goes on with the networks. */
  callsItselfInline: (name: string) => `Calls itself \u201c${name}\u201d, not verified`,
} as const;

/** What the link capsule says above the lock screen while an app's link waits for the unlock. */
export const linkWaitingCopy = 'Opening an app after unlock';
