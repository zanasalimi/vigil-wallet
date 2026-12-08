import { isReadableDecimals } from '../money/amount';
import { confusableSkeleton, looksLikeSpam, sanitizeName, sanitizeSymbol } from '../text/sanitize';
import { findListedToken, listedTokensFor } from './lists';

/** What the app knows about a token before it decides whether to show it. */
export interface TokenFacts {
  chainId: number;
  address: string;
  symbol: string;
  name: string;
  decimals: number;
}

export type TokenChoice = 'shown' | 'hidden';
export type HiddenReason = 'unlisted' | 'lookalike' | 'suspicious' | 'unreadable';

export interface TokenView {
  visible: boolean;
  reason: HiddenReason | null;
  listed: boolean;
  /** Sanitised symbol and name for lists. */
  symbol: string;
  name: string;
  /** What lists show: the name, or a fixed label for a token that looks like a trap. */
  displayName: string;
  /** The sanitised name as plain text, for token detail only. */
  rawName: string;
  /** The listed symbol this token copies, when it does. */
  lookalikeOf: string | null;
}

export const suspiciousTokenName = 'Suspicious token';

function lookalikeOf(facts: TokenFacts): string | null {
  const symbol = confusableSkeleton(facts.symbol);
  const name = confusableSkeleton(facts.name);
  for (const listed of listedTokensFor(facts.chainId)) {
    if (
      confusableSkeleton(listed.symbol) === symbol ||
      confusableSkeleton(listed.name) === name ||
      confusableSkeleton(listed.symbol) === name
    ) {
      return listed.symbol;
    }
  }
  return null;
}

/** Decides what the list shows for a token and why it might be hidden. */
export function classifyToken(facts: TokenFacts, choice: TokenChoice | undefined): TokenView {
  const listedEntry = findListedToken(facts.chainId, facts.address);
  const symbol = sanitizeSymbol(listedEntry?.symbol ?? facts.symbol).text;
  const name = sanitizeName(listedEntry?.name ?? facts.name).text;
  const base = {
    listed: listedEntry !== undefined,
    symbol,
    name,
    rawName: name,
    lookalikeOf: null,
  };

  if (!isReadableDecimals(facts.decimals)) {
    return { ...base, visible: false, reason: 'unreadable', displayName: name };
  }
  if (listedEntry !== undefined) {
    return { ...base, visible: choice !== 'hidden', reason: null, displayName: name };
  }

  const suspicious = looksLikeSpam(facts.name) || looksLikeSpam(facts.symbol);
  const copied = suspicious ? null : lookalikeOf(facts);
  const reason: HiddenReason = suspicious
    ? 'suspicious'
    : copied === null
      ? 'unlisted'
      : 'lookalike';
  return {
    ...base,
    visible: choice === 'shown',
    reason,
    displayName: suspicious ? suspiciousTokenName : name,
    lookalikeOf: copied,
  };
}
