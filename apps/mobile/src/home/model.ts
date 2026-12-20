import type { Address } from 'viem';

import type { BalanceSnapshot } from '../balances/types';
import { chainsForMode, nativeInfo, type NetworkMode, type SupportedChain } from '../chains/chains';
import { fiatValueE18, formatFiat, formatBalance, formatPercent, minus } from '../money/amount';
import { freshnessOf, priceFor, type PriceFreshness, type PriceSnapshot } from '../prices/prices';
import { tokenKey, type DiscoveredToken } from '../store/persona';
import { classifyToken, type HiddenReason, type TokenChoice } from '../tokens/classify';
import { findListedToken } from '../tokens/lists';

export interface HomeInput {
  mode: NetworkMode;
  chains: readonly SupportedChain[];
  activeChainId: number;
  snapshots: Readonly<Record<string, BalanceSnapshot | undefined>>;
  discovered: readonly DiscoveredToken[];
  choices: Readonly<Record<string, TokenChoice>>;
  prices: PriceSnapshot | null;
  nowMs: number;
  unreachable: readonly number[];
}

export interface HomeRow {
  key: string;
  chainId: number;
  chainName: string;
  /** Null for the network's native coin. */
  token: Address | null;
  symbol: string;
  name: string;
  displayName: string;
  decimals: number;
  balance: bigint;
  amount: string;
  /** Dollar value as text, or null when there is no usable price (always null on testnets). */
  fiat: string | null;
  fiatE18: bigint | null;
  /** The token's price change over the last day, signed, or null without a price for yesterday. */
  change: { text: string; direction: 'up' | 'down' | 'flat' } | null;
  listed: boolean;
  hiddenReason: HiddenReason | null;
  lookalikeOf: string | null;
  rawName: string;
}

export type Hero =
  | { kind: 'native'; text: string; chainName: string }
  | {
      kind: 'usd';
      total: string | null;
      delta: string | null;
      deltaNegative: boolean;
      percent: string | null;
      unpriced: number;
      priceState: PriceFreshness;
      priceAgeMs: number | null;
    };

export interface HomeModel {
  hero: Hero;
  rows: HomeRow[];
  hidden: HomeRow[];
  /** The oldest read among the enabled networks, in milliseconds. */
  oldestAtMs: number | null;
  unreachableChains: string[];
  loaded: boolean;
}

/** The coin is named after its network, so five rows of "ETH" on five test networks stay apart. */
function nativeTitle(chain: SupportedChain, symbol: string): string {
  return chain.id === 1 ? 'Ethereum' : `${chain.name} ${symbol}`;
}

function signedFiat(e18: bigint): string {
  return e18 < 0n ? `${minus}${formatFiat(-e18)}` : `+${formatFiat(e18)}`;
}

/**
 * Tokens with a balance, plus tokens the user or an app added on purpose, which stay listed at
 * zero so a token added on purpose never seems to vanish.
 */
function heldTokens(
  snap: BalanceSnapshot | undefined,
  chainId: number,
  input: HomeInput,
): { token: Address; balance: bigint }[] {
  const held = (snap?.tokens ?? []).filter((entry) => entry.balance > 0n);
  const seen = new Set(held.map((entry) => entry.token.toLowerCase()));
  for (const entry of input.discovered) {
    if (entry.chainId !== chainId || seen.has(entry.address.toLowerCase())) continue;
    if (input.choices[tokenKey(chainId, entry.address)] === undefined) continue;
    seen.add(entry.address.toLowerCase());
    held.push({ token: entry.address, balance: 0n });
  }
  return held;
}

/** Everything Home shows, derived from cached balances, token lists, user choices and prices. */
export function buildHome(input: HomeInput): HomeModel {
  const usable =
    input.prices === null ? 'unavailable' : freshnessOf(input.prices.asOfMs, input.nowMs);
  const useFiat = input.mode === 'mainnet' && input.prices !== null && usable !== 'unavailable';

  const visible: HomeRow[] = [];
  const hidden: HomeRow[] = [];

  for (const chain of input.chains) {
    const snap = input.snapshots[String(chain.id)];
    const native = nativeInfo(chain);
    const priceOf = (token: Address | null) =>
      useFiat && input.prices !== null ? priceFor(input.prices, chain.id, token) : undefined;

    const make = (
      token: Address | null,
      symbol: string,
      name: string,
      decimals: number,
      balance: bigint,
    ): Omit<HomeRow, 'hiddenReason' | 'lookalikeOf' | 'listed' | 'displayName' | 'rawName'> => {
      const price = priceOf(token);
      const fiatE18 = price === undefined ? null : fiatValueE18(balance, decimals, price.usdE18);
      const yesterday = price?.usd24hAgoE18;
      const change =
        price === undefined || yesterday === undefined || yesterday === null || yesterday <= 0n
          ? null
          : {
              text: formatPercent(price.usdE18, yesterday),
              direction:
                price.usdE18 > yesterday
                  ? ('up' as const)
                  : price.usdE18 < yesterday
                    ? ('down' as const)
                    : ('flat' as const),
            };
      return {
        key: `${String(chain.id)}:${token ?? 'native'}`,
        chainId: chain.id,
        chainName: chain.name,
        token,
        symbol,
        name,
        decimals,
        balance,
        amount: formatBalance(balance, decimals, symbol),
        fiat: fiatE18 === null ? null : formatFiat(fiatE18),
        fiatE18,
        change,
      };
    };

    visible.push({
      ...make(null, native.symbol, chain.viem.nativeCurrency.name, 18, snap?.native ?? 0n),
      listed: true,
      hiddenReason: null,
      lookalikeOf: null,
      displayName: nativeTitle(chain, native.symbol),
      rawName: chain.viem.nativeCurrency.name,
    });

    for (const held of heldTokens(snap, chain.id, input)) {
      const listed = findListedToken(chain.id, held.token);
      const found = input.discovered.find(
        (entry) =>
          entry.chainId === chain.id && entry.address.toLowerCase() === held.token.toLowerCase(),
      );
      const facts = listed ?? found;
      if (facts === undefined) continue;
      const view = classifyToken(
        {
          chainId: chain.id,
          address: held.token,
          symbol: facts.symbol,
          name: facts.name,
          decimals: facts.decimals,
        },
        input.choices[tokenKey(chain.id, held.token)],
      );
      const row: HomeRow = {
        ...make(held.token, view.symbol, view.name, facts.decimals, held.balance),
        listed: view.listed,
        hiddenReason: view.reason,
        lookalikeOf: view.lookalikeOf,
        displayName: view.displayName,
        rawName: view.rawName,
      };
      (view.visible ? visible : hidden).push(row);
    }
  }

  const chainOrder = (row: HomeRow) => input.chains.findIndex((chain) => chain.id === row.chainId);
  visible.sort((a, b) => {
    if (input.mode === 'mainnet' && useFiat) {
      const left = a.fiatE18 ?? -1n;
      const right = b.fiatE18 ?? -1n;
      if (left !== right) return left > right ? -1 : 1;
      return a.balance > b.balance ? -1 : a.balance < b.balance ? 1 : 0;
    }
    if (chainOrder(a) !== chainOrder(b)) return chainOrder(a) - chainOrder(b);
    if ((a.token === null) !== (b.token === null)) return a.token === null ? -1 : 1;
    return a.balance > b.balance ? -1 : a.balance < b.balance ? 1 : 0;
  });

  const times = input.chains.flatMap((chain) => {
    const snap = input.snapshots[String(chain.id)];
    return snap === undefined ? [] : [snap.atMs];
  });
  const active = input.chains.find((chain) => chain.id === input.activeChainId) ?? input.chains[0];
  const activeSnap = active === undefined ? undefined : input.snapshots[String(active.id)];

  let hero: Hero;
  if (input.mode === 'testnet') {
    const chain = active ?? chainsForMode('testnet')[0];
    hero = {
      kind: 'native',
      text: `${formatBalance(activeSnap?.native ?? 0n, 18, chain === undefined ? 'ETH' : nativeInfo(chain).symbol)} ${chain === undefined ? 'ETH' : nativeInfo(chain).symbol}`,
      chainName: chain?.name ?? '',
    };
  } else if (!useFiat) {
    hero = {
      kind: 'usd',
      total: null,
      delta: null,
      deltaNegative: false,
      percent: null,
      unpriced: visible.length,
      priceState: 'unavailable',
      priceAgeMs: null,
    };
  } else {
    let total = 0n;
    let before = 0n;
    let changeBase = 0n;
    let unpriced = 0;
    for (const row of visible) {
      if (row.fiatE18 === null) {
        if (row.balance > 0n) unpriced += 1;
        continue;
      }
      total += row.fiatE18;
      const price =
        input.prices === null ? undefined : priceFor(input.prices, row.chainId, row.token);
      if (price?.usd24hAgoE18 !== undefined && price.usd24hAgoE18 !== null) {
        before += fiatValueE18(row.balance, row.decimals, price.usd24hAgoE18);
        changeBase += row.fiatE18;
      }
    }
    const delta = changeBase - before;
    hero = {
      kind: 'usd',
      total: formatFiat(total),
      delta: before > 0n ? signedFiat(delta) : null,
      deltaNegative: delta < 0n,
      percent: before > 0n ? formatPercent(changeBase, before) : null,
      unpriced,
      priceState: usable,
      priceAgeMs: input.prices === null ? null : input.nowMs - input.prices.asOfMs,
    };
  }

  return {
    hero,
    rows: visible,
    hidden,
    oldestAtMs: times.length === 0 ? null : Math.min(...times),
    unreachableChains: input.chains
      .filter((chain) => input.unreachable.includes(chain.id))
      .map((chain) => chain.name),
    loaded: times.length > 0,
  };
}

/**
 * The rows Home draws: what is held, tokens added on purpose, and the active network's own coin.
 * Another network's coin at zero stays out of the list, so a wallet is not a column of empty rows.
 */
export function heldRows(rows: readonly HomeRow[], activeChainId: number): HomeRow[] {
  return rows.filter(
    (row) => row.balance > 0n || row.token !== null || row.chainId === activeChainId,
  );
}
