import { getAddress, parseUnits, type Address, type Hex } from 'viem';

import type { PriceEntry, PriceSnapshot } from '../prices/prices';
import type { WalletId } from '../signing/signer';
import type { Alert } from '../alerts/types';
import type { VaultSummary, VaultsSnapshot } from '../vaultbook/types';
import type { ApprovalEvent, Contact, SentRecord } from '../store/persona';
import type { SessionSummary } from '../walletconnect/manager';

// Development fixtures that mirror the design kit's Main wallet, so two phones can be compared
// like for like when public test endpoints leave screens loading. Nothing here is read by a
// signing path, and the whole module is compiled out of release builds.

// The kit's example addresses are not all valid checksums, so each is normalised once here.
const addr = (text: string): Address => getAddress(text.toLowerCase());

export const usdcBase: Address = addr('0x833589fcd6edb6e08f4c7c32d4f71b54bda02913');
export const arbArbitrum: Address = addr('0x912ce59144191c1204e64559fe8253a0e49e6548');
export const opOptimism: Address = addr('0x4200000000000000000000000000000000000042');

export const mainnetIds = { ethereum: 1, base: 8453, arbitrum: 42161, optimism: 10, polygon: 137 };

const hex = (digits: string): Hex => `0x${digits.padEnd(64, '0')}`;

/** What the kit's Main wallet holds, by chain. The totals add up to the hero's $12,480.32. */
export const holdings = {
  eth: parseUnits('2.418', 18),
  usdc: parseUnits('2950', 6),
  arb: parseUnits('1104.6', 18),
};

function ceilDiv(top: bigint, bottom: bigint): bigint {
  return (top + bottom - 1n) / bottom;
}

/** The price that makes `units` of a token worth exactly `cents`, so the screen shows the kit's dollars. */
function priceFor(cents: bigint, units: bigint, decimals: number): bigint {
  return ceilDiv(cents * 10n ** 16n * 10n ** BigInt(decimals), units);
}

// Percent changes are applied to the price: ago = price / (1 + change), in thousandths.
function ago(price: bigint, thousandths: bigint): bigint {
  return (price * 1000n) / (1000n + thousandths);
}

const ethUsd = priceFor(891240n, holdings.eth, 18);
const arbUsd = priceFor(61792n, holdings.arb, 18);
const opUsd = 2_100_000_000_000_000_000n;

function nativeEntries(): PriceEntry[] {
  return Object.values(mainnetIds)
    .filter((id) => id !== mainnetIds.polygon)
    .map((chainId) => ({
      chainId,
      token: null,
      usdE18: ethUsd,
      usd24hAgoE18: ago(ethUsd, 21n),
    }));
}

export function kitPrices(nowMs: number): PriceSnapshot {
  const dollar = 10n ** 18n;
  return {
    asOfMs: nowMs,
    entries: [
      ...nativeEntries(),
      { chainId: mainnetIds.base, token: usdcBase, usdE18: dollar, usd24hAgoE18: dollar },
      {
        chainId: mainnetIds.arbitrum,
        token: arbArbitrum,
        usdE18: arbUsd,
        usd24hAgoE18: (arbUsd * 10000n) / 9858n,
      },
      {
        chainId: mainnetIds.optimism,
        token: opOptimism,
        usdE18: opUsd,
        usd24hAgoE18: ago(opUsd, -8n),
      },
    ],
  };
}

export function kitHoldings(chainId: number): {
  native: bigint;
  tokens: readonly { token: Address; balance: bigint }[];
} {
  const native = chainId === mainnetIds.ethereum ? holdings.eth : 0n;
  const tokens =
    chainId === mainnetIds.base
      ? [{ token: usdcBase, balance: holdings.usdc }]
      : chainId === mainnetIds.arbitrum
        ? [{ token: arbArbitrum, balance: holdings.arb }]
        : [];
  return { native, tokens };
}

export const kitContacts: readonly Contact[] = [
  { name: 'Sara', address: addr('0x71C90e3a8F21bD4c7709Ab1e44e2b9d05c7e8a3F') },
  { name: 'ali.eth', address: addr('0x3Bd2F0a91c77E4b2D10e8aC5b6F4D2e9a01d19aC') },
  {
    name: 'Coinbase deposit',
    address: addr('0x9aE1c4B7d2E3f0A6B85c9D1e2F3a4B5c6D7e77D0'),
    note: 'your exchange',
  },
  { name: 'Mom', address: addr('0x5C2dA8e1F7b04c3D92aE1f6B7c8D9e0F1a2B4e61') },
  {
    name: 'Cold storage',
    address: addr('0xC01d5a7E9b2C4d6E8f0A1b3C5d7E9f1A3b5Cd77e'),
    note: 'Ledger',
  },
];

const hour = 3_600_000;
const day = 24 * hour;

function sent(
  from: Address,
  patch: Partial<SentRecord> & Pick<SentRecord, 'hash' | 'to' | 'amount' | 'sentAtMs' | 'nonce'>,
): SentRecord {
  return {
    chainId: mainnetIds.ethereum,
    from,
    recipientName: null,
    token: null,
    symbol: 'ETH',
    decimals: 18,
    rawTransaction: '0x',
    kind: 'send',
    replaces: null,
    status: 'confirmed',
    feePaid: 21_000n * 12_000_000_000n,
    maxFeePerGas: 20_000_000_000n,
    maxPriorityFeePerGas: 1_000_000_000n,
    gasLimit: 21_000n,
    l1FeeBuffer: 0n,
    ...patch,
  };
}

export function kitSent(account: Address, nowMs: number): readonly SentRecord[] {
  return [
    sent(account, {
      hash: hex('a1'),
      to: kitContacts[0]?.address ?? account,
      recipientName: 'Sara',
      amount: parseUnits('0.05', 18),
      sentAtMs: nowMs - day,
      nonce: 41,
    }),
    sent(account, {
      hash: hex('a2'),
      chainId: mainnetIds.base,
      to: addr('0x7a9F5b1C3e8D2a406F7b9C1d3E5f70a802cE02cE'),
      recipientName: 'FastBridge',
      token: usdcBase,
      symbol: 'USDC',
      decimals: 6,
      amount: 0n,
      kind: 'revoke',
      sentAtMs: nowMs - 2 * day,
      nonce: 40,
      feePaid: 3_000_000_000_000n,
    }),
    sent(account, {
      hash: hex('a3'),
      to: kitContacts[1]?.address ?? account,
      recipientName: 'ali.eth',
      amount: parseUnits('0.02', 18),
      sentAtMs: nowMs - 3 * 60_000,
      nonce: 42,
      status: 'pending',
      feePaid: null,
    }),
  ];
}

export function kitApprovalLog(account: Address, nowMs: number): readonly ApprovalEvent[] {
  return [
    {
      id: 'kit-blocked',
      outcome: 'blocked',
      chainId: mainnetIds.ethereum,
      from: account,
      token: addr('0xdAC17F958D2ee523a2206206994597C13D831ec7'),
      symbol: 'USDT',
      decimals: 6,
      spender: addr('0x9e0F1a2B4e615C2dA8e1F7b04c3D92aE1f6B7c8D'),
      amount: 2n ** 256n - 1n,
      limited: false,
      atMs: nowMs - 26 * hour,
      hash: null,
      status: 'confirmed',
      feePaid: null,
    },
  ];
}

export function kitSessions(account: Address, nowMs: number): readonly SessionSummary[] {
  const open = (
    topic: string,
    domain: string,
    claimedName: string,
    chain: number,
    ageMs: number,
  ): SessionSummary => ({
    topic,
    domain,
    account,
    walletId: null,
    verified: true,
    chains: [chain],
    connectedAt: nowMs - ageMs,
    lastUsedAt: nowMs - ageMs,
    claimedName,
  });
  return [
    open('kit-uniswap', 'app.uniswap.org', 'Uniswap', mainnetIds.base, 2 * day),
    open('kit-aave', 'aave.com', 'Aave', mainnetIds.ethereum, 21 * day),
    open('kit-opensea', 'opensea.io', 'OpenSea', mainnetIds.ethereum, 60 * day),
  ];
}

export const spenders = {
  fastBridge: addr('0x7a9F5b1C3e8D2a406F7b9C1d3E5f70a802cE02cE'),
  uniswap: addr('0x3fC91A3afd70395Cd496C647d5a6CC9D4B2b7FAD'),
  pendle: addr('0x888888888889758F76e7103c6CbF23ABbF58F946'),
  oneInch: addr('0x111111125421cA6dc452d289314280a0f8842A65'),
  gmx: addr('0x7C68C7866A64FA2160F78EEaE12217FFbf871fa8'),
  // The kit's fourth row: an app nobody has named, so it shows as its short address.
  stranger: addr('0x7a9F0e8B5c2D41a97E3b6F1d80C4a5b7e9d302cE'),
};

export const daiEthereum: Address = addr('0x6b175474e89094c44da98b954eedeac495271d0f');
export const wethBase: Address = addr('0x4200000000000000000000000000000000000006');
export const usdtEthereum: Address = addr('0xdAC17F958D2ee523a2206206994597C13D831ec7');
export const unlimited = 2n ** 256n - 1n;

export const tokenFacts: Readonly<
  Record<string, { symbol: string; name: string; decimals: number }>
> = {
  [wethBase.toLowerCase()]: { symbol: 'WETH', name: 'Wrapped Ether', decimals: 18 },
  [usdtEthereum.toLowerCase()]: { symbol: 'USDT', name: 'Tether USD', decimals: 6 },
};

export interface KitGrant {
  chainId: number;
  token: Address;
  spender: Address;
  /** What the chain reports as the live allowance. */
  amount: bigint;
  ageMs: number;
  level: 'safe' | 'caution' | 'red';
  reasons: readonly string[];
}

export const kitGrants: readonly KitGrant[] = [
  {
    chainId: mainnetIds.base,
    token: usdcBase,
    spender: spenders.fastBridge,
    amount: unlimited,
    ageMs: 41 * day,
    level: 'red',
    reasons: ['hack_flag_red', 'unverified_contract'],
  },
  {
    chainId: mainnetIds.ethereum,
    token: usdtEthereum,
    spender: spenders.pendle,
    amount: unlimited,
    ageMs: hour,
    level: 'caution',
    reasons: ['unverified_contract'],
  },
  {
    chainId: mainnetIds.ethereum,
    token: usdtEthereum,
    spender: spenders.oneInch,
    amount: unlimited,
    ageMs: 9 * day,
    level: 'safe',
    reasons: [],
  },
  {
    chainId: mainnetIds.base,
    token: wethBase,
    spender: spenders.uniswap,
    amount: parseUnits('0.5', 18),
    ageMs: 3 * day,
    level: 'safe',
    reasons: [],
  },
  {
    chainId: mainnetIds.ethereum,
    token: daiEthereum,
    spender: spenders.stranger,
    amount: parseUnits('500', 18),
    ageMs: 120 * day,
    level: 'safe',
    reasons: [],
  },
  {
    chainId: mainnetIds.arbitrum,
    token: arbArbitrum,
    spender: spenders.gmx,
    amount: parseUnits('200', 18),
    ageMs: 12 * day,
    level: 'safe',
    reasons: [],
  },
];

export const blockNumber = 21_000_000n;

export function kitHead(nowMs: number) {
  return {
    number: blockNumber,
    timestamp: BigInt(Math.floor(nowMs / 1000)),
    baseFeePerGas: 12_000_000_000n,
  };
}

export function kitAlerts(nowMs: number, walletId?: WalletId): readonly Alert[] {
  const base = {
    nonce: '',
    ...(walletId === undefined ? {} : { walletId }),
    blockNumber,
    count: 1,
    state: 'open' as const,
    handledAtMs: null,
    expectedUntilMs: null,
  };
  return [
    {
      ...base,
      key: `contract_hacked|${String(mainnetIds.base)}|${spenders.fastBridge.toLowerCase()}|`,
      kind: 'contract_hacked',
      level: 'red',
      chainId: mainnetIds.base,
      address: spenders.fastBridge,
      role: 'spender',
      flagId: 'kit-1',
      facts: { victims: 213 },
      firstSeenMs: nowMs - 2 * 60_000,
      lastSeenMs: nowMs - 2 * 60_000,
    },
    {
      ...base,
      key: `unlimited_approval|${String(mainnetIds.ethereum)}|${spenders.pendle.toLowerCase()}|`,
      kind: 'unlimited_approval',
      level: 'caution',
      chainId: mainnetIds.ethereum,
      address: spenders.pendle,
      role: 'spender',
      token: usdtEthereum,
      flagId: 'kit-2',
      facts: {},
      firstSeenMs: nowMs - hour,
      lastSeenMs: nowMs - hour,
    },
  ];
}

export function kitVaults(nowSeconds: number): VaultsSnapshot {
  const empty = { queue: [], tokens: [], readAt: nowSeconds, legacyKey: false } as const;
  const key = (safe: Address) => ({ chainId: 84532n, safe });
  const savings: VaultSummary = {
    ...empty,
    id: 'kit-savings',
    key: key(addr('0x2bE07aF4c3D19e850A6bC2f74D19e3B8a05C71d6')),
    role: 'owner',
    name: 'Savings',
    peerName: 'Sam',
    peerAddress: addr('0x5a3e7c1b9d2f4e6a8b0c2d4e6f8a0b2cbe142538'),
    status: 'waiting',
    delayHours: 48,
    balance: parseUnits('9.2', 18),
    queue: [
      {
        nonce: 0n,
        value: parseUnits('2', 18),
        to: kitContacts[0]?.address ?? '',
        readyAt: nowSeconds + 31 * 3600,
      },
    ],
  };
  const travel: VaultSummary = {
    ...empty,
    id: 'kit-travel',
    key: key(addr('0x5afe1a7e00000000000000000000000000000000')),
    role: 'owner',
    name: 'Travel fund',
    peerName: '',
    peerAddress: '',
    status: 'no-guardian',
    delayHours: 48,
    balance: parseUnits('0.5', 18),
  };
  return {
    owned: [savings, travel],
    guarded: [],
    limits: { owned: 4, guarded: 4 },
    network: { name: 'Base Sepolia', test: true, symbol: 'ETH', decimals: 18 },
    health: 'ok',
    gas: { balance: parseUnits('0.25', 18), perStop: 120_000_000_000_000n },
    offline: false,
    checkedAt: nowSeconds,
  };
}
