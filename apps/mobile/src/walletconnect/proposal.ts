import { chainStatus, parseEip155Chain, type NetworkContext } from './chains';
import { findLookalike, hostOf, isIdnHost, matchesReservedName, registrableDomain } from './domain';
import type { PhishingList } from './phishing';

export type VerifyValidation = 'VALID' | 'INVALID' | 'UNKNOWN';

export interface ProposalNamespace {
  chains?: readonly string[];
  methods: readonly string[];
  events: readonly string[];
}

export interface ProposalInput {
  /** What the dapp says about itself. Untrusted. */
  proposer: { name: string; url: string };
  verify: { validation: VerifyValidation; origin: string; isScam: boolean };
  requiredNamespaces: Readonly<Record<string, ProposalNamespace>>;
  optionalNamespaces: Readonly<Record<string, ProposalNamespace>>;
}

export interface ProposalContext {
  /** Unix seconds. */
  now: number;
  phishing: PhishingList;
  /** Domains of well-known dapps, for the lookalike check. */
  knownDomains: readonly string[];
  network: NetworkContext;
  /** Accounts that can sign. Watch-only accounts are not included. */
  signingAccounts: readonly string[];
}

export type FindingSeverity = 'info' | 'caution' | 'blocked';

export type ProposalFinding =
  | { kind: 'verify_valid'; severity: 'info' }
  | { kind: 'verify_unknown'; severity: 'caution' }
  | { kind: 'verify_invalid'; severity: 'blocked' }
  | { kind: 'verify_scam'; severity: 'blocked' }
  | { kind: 'phishing'; severity: 'blocked' }
  | { kind: 'lists_stale'; severity: 'caution' }
  | { kind: 'lists_unavailable'; severity: 'caution' }
  | { kind: 'lookalike'; severity: 'caution'; known: string }
  | { kind: 'claims_known_dapp'; severity: 'caution'; known: string }
  | { kind: 'insecure_origin'; severity: 'caution' }
  | { kind: 'idn_domain'; severity: 'caution' }
  | { kind: 'reserved_name'; severity: 'blocked' }
  | { kind: 'chain_unknown'; severity: 'blocked'; chainId: number | null }
  | { kind: 'chain_other_mode'; severity: 'blocked'; chainId: number }
  | { kind: 'unsupported_namespace'; severity: 'blocked' }
  | { kind: 'no_signing_account'; severity: 'blocked' }
  | { kind: 'invalid_origin'; severity: 'blocked' };

export type ConnectOutcome = 'safe' | 'caution' | 'blocked';

export interface ProposalAssessment {
  outcome: ConnectOutcome;
  /** Lowercase host that identifies the dapp; null only when no usable origin exists. */
  host: string | null;
  registrable: string | null;
  /** The host Verify confirmed, when it did. */
  verifiedHost: string | null;
  /** The host the proposal says it is. Evidence only: a dapp can name any site. */
  claimedHost: string | null;
  findings: readonly ProposalFinding[];
  approvedChains: readonly number[];
  methods: readonly string[];
  events: readonly string[];
  signingAccounts: readonly string[];
}

export const approvedEvents = ['chainChanged', 'accountsChanged'] as const;

const maxMethods = 64;
const methodPattern = /^[A-Za-z0-9_]{1,64}$/;

function chainsOf(
  namespaces: Readonly<Record<string, ProposalNamespace>>,
  target: number[],
): { foreign: boolean; malformed: boolean; methods: string[]; hasEip155: boolean } {
  let foreign = false;
  let malformed = false;
  let hasEip155 = false;
  const methods: string[] = [];
  for (const [key, namespace] of Object.entries(namespaces)) {
    const [family, reference] = key.split(':');
    if (family !== 'eip155') {
      foreign = true;
      continue;
    }
    hasEip155 = true;
    const ids = [...(reference === undefined ? [] : [key]), ...(namespace.chains ?? [])];
    for (const id of ids) {
      const parsed = parseEip155Chain(id);
      if (parsed === null) malformed = true;
      else if (!target.includes(parsed)) target.push(parsed);
    }
    methods.push(...namespace.methods);
  }
  return { foreign, malformed, methods, hasEip155 };
}

function outcomeOf(findings: readonly ProposalFinding[]): ConnectOutcome {
  if (findings.some((finding) => finding.severity === 'blocked')) return 'blocked';
  return findings.some((finding) => finding.severity === 'caution') ? 'caution' : 'safe';
}

/**
 * Decides how the connect screen treats a proposal. Everything the dapp says about itself is
 * evidence at best: the identity is the host Verify confirms, or the one the URL claims.
 */
export function assessProposal(input: ProposalInput, context: ProposalContext): ProposalAssessment {
  const findings: ProposalFinding[] = [];
  const verified = hostOf(input.verify.origin);
  const claimed = hostOf(input.proposer.url);
  const identity = verified ?? claimed;
  const host = identity?.host ?? null;

  if (identity === null) findings.push({ kind: 'invalid_origin', severity: 'blocked' });

  switch (input.verify.validation) {
    case 'VALID':
      findings.push({ kind: 'verify_valid', severity: 'info' });
      break;
    case 'UNKNOWN':
      findings.push({ kind: 'verify_unknown', severity: 'caution' });
      break;
    case 'INVALID':
      findings.push({ kind: 'verify_invalid', severity: 'blocked' });
      break;
  }
  if (input.verify.isScam) findings.push({ kind: 'verify_scam', severity: 'blocked' });

  const hostsToCheck = new Set([verified?.host, claimed?.host].filter((h) => h !== undefined));
  if ([...hostsToCheck].some((candidate) => context.phishing.check(candidate) === 'blocked')) {
    findings.push({ kind: 'phishing', severity: 'blocked' });
  }
  const freshness = context.phishing.freshness(context.now);
  if (freshness === 'stale') findings.push({ kind: 'lists_stale', severity: 'caution' });
  if (freshness === 'unavailable')
    findings.push({ kind: 'lists_unavailable', severity: 'caution' });

  if (identity !== null) {
    const confirmedClaim =
      input.verify.validation === 'VALID' &&
      verified !== null &&
      claimed !== null &&
      registrableDomain(verified.host) === registrableDomain(claimed.host);
    const impersonated = confirmedClaim
      ? undefined
      : context.knownDomains.find(
          (known) => claimed?.host === known || claimed?.host.endsWith(`.${known}`) === true,
        );
    if (impersonated !== undefined) {
      findings.push({ kind: 'claims_known_dapp', severity: 'caution', known: impersonated });
    }
    const known = findLookalike(identity.host, context.knownDomains);
    if (known !== null) findings.push({ kind: 'lookalike', severity: 'caution', known });
    if (identity.scheme === 'http') findings.push({ kind: 'insecure_origin', severity: 'caution' });
    if (isIdnHost(identity.host)) findings.push({ kind: 'idn_domain', severity: 'caution' });
    if (matchesReservedName(input.proposer.name, identity.host)) {
      findings.push({ kind: 'reserved_name', severity: 'blocked' });
    }
  }

  const required: number[] = [];
  const optional: number[] = [];
  const requiredNs = chainsOf(input.requiredNamespaces, required);
  const optionalNs = chainsOf(input.optionalNamespaces, optional);
  if (requiredNs.foreign || !(requiredNs.hasEip155 || optionalNs.hasEip155)) {
    findings.push({ kind: 'unsupported_namespace', severity: 'blocked' });
  }
  if (requiredNs.malformed)
    findings.push({ kind: 'chain_unknown', severity: 'blocked', chainId: null });
  for (const chainId of required) {
    const status = chainStatus(chainId, context.network);
    if (status === 'other_mode')
      findings.push({ kind: 'chain_other_mode', severity: 'blocked', chainId });
    else if (status !== 'available')
      findings.push({ kind: 'chain_unknown', severity: 'blocked', chainId });
  }

  const approvedChains = [...required, ...optional].filter(
    (chainId, index, all) =>
      all.indexOf(chainId) === index && chainStatus(chainId, context.network) === 'available',
  );
  const blockedByChain = findings.some(
    (finding) => finding.kind === 'chain_unknown' || finding.kind === 'chain_other_mode',
  );
  if (
    approvedChains.length === 0 &&
    !blockedByChain &&
    (requiredNs.hasEip155 || optionalNs.hasEip155)
  ) {
    findings.push({ kind: 'chain_unknown', severity: 'blocked', chainId: optional[0] ?? null });
  }
  if (context.signingAccounts.length === 0) {
    findings.push({ kind: 'no_signing_account', severity: 'blocked' });
  }

  const methods = [...requiredNs.methods, ...optionalNs.methods]
    .filter((method) => methodPattern.test(method))
    .filter((method, index, all) => all.indexOf(method) === index)
    .slice(0, maxMethods);

  return {
    outcome: outcomeOf(findings),
    host,
    registrable: host === null ? null : registrableDomain(host),
    verifiedHost: verified?.host ?? null,
    claimedHost: claimed?.host ?? null,
    findings,
    approvedChains,
    methods,
    events: approvedEvents,
    signingAccounts: context.signingAccounts,
  };
}

// A type alias, not an interface, so it fits the client's string-keyed namespace map.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type ApprovedNamespaces = {
  eip155: {
    chains: string[];
    accounts: string[];
    methods: string[];
    events: string[];
  };
};

/**
 * The namespaces to send with an approval. Typed-data and `eth_sign` stay in the list
 * because dapps require them at connect time; each such request is refused when it arrives.
 */
export function buildApproval(assessment: ProposalAssessment, account: string): ApprovedNamespaces {
  if (assessment.outcome === 'blocked') throw new Error('blocked');
  if (!assessment.signingAccounts.some((own) => own.toLowerCase() === account.toLowerCase())) {
    throw new Error('account');
  }
  return {
    eip155: {
      chains: assessment.approvedChains.map((chainId) => `eip155:${String(chainId)}`),
      accounts: assessment.approvedChains.map((chainId) => `eip155:${String(chainId)}:${account}`),
      methods: [...assessment.methods],
      events: [...assessment.events],
    },
  };
}
