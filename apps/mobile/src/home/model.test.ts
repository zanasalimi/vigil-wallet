import { chainById } from '../chains/chains';
import type { PriceSnapshot } from '../prices/prices';
import type { BalanceSnapshot } from '../balances/types';
import { buildHome, heldRows, type HomeInput } from './model';

const me = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const e18 = 10n ** 18n;
const usdcMain = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const stranger = '0x1111111111111111111111111111111111111111' as const;
const now = 1_000_000_000;

function snapshot(
  chainId: number,
  native: bigint,
  tokens: BalanceSnapshot['tokens'] = [],
  atMs = now,
): BalanceSnapshot {
  return { chainId, account: me, native, nativeAgreement: 'agree', tokens, blockNumber: 1n, atMs };
}

const prices: PriceSnapshot = {
  asOfMs: now,
  entries: [
    { chainId: 1, token: null, usdE18: 3000n * e18, usd24hAgoE18: 2900n * e18 },
    { chainId: 1, token: usdcMain, usdE18: e18, usd24hAgoE18: null },
  ],
};

function input(overrides: Partial<HomeInput> = {}): HomeInput {
  return {
    mode: 'testnet',
    chains: [chainById(11155111), chainById(84532)],
    activeChainId: 11155111,
    snapshots: {},
    discovered: [],
    choices: {},
    prices: null,
    nowMs: now,
    unreachable: [],
    ...overrides,
  };
}

describe('buildHome on testnets', () => {
  it('shows the active network native balance and never a dollar amount', () => {
    const home = buildHome(
      input({
        snapshots: {
          '11155111': snapshot(11155111, 25n * 10n ** 17n),
          '84532': snapshot(84532, e18),
        },
      }),
    );
    expect(home.hero).toEqual({ kind: 'native', text: '2.5000 ETH', chainName: 'Sepolia' });
    expect(home.rows.every((row) => row.fiat === null)).toBe(true);
  });

  it('always lists every enabled network native token, even at zero, in network order', () => {
    const home = buildHome(input({ snapshots: { '11155111': snapshot(11155111, 0n) } }));
    expect(home.rows.map((row) => [row.chainName, row.symbol, row.amount])).toEqual([
      ['Sepolia', 'ETH', '0.0000'],
      ['Base Sepolia', 'ETH', '0.0000'],
    ]);
  });

  it('names each native coin after its network', () => {
    const home = buildHome(input({ snapshots: { '11155111': snapshot(11155111, 0n) } }));
    expect(home.rows.map((row) => row.displayName)).toEqual(['Sepolia ETH', 'Base Sepolia ETH']);
    const main = buildHome(input({ mode: 'mainnet', chains: [chainById(1), chainById(8453)] }));
    expect(main.rows.map((row) => row.displayName)).toEqual(['Ethereum', 'Base ETH']);
  });

  it('shows a listed token with a balance and hides unlisted ones', () => {
    const usdc = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
    const home = buildHome(
      input({
        snapshots: {
          '11155111': snapshot(11155111, 0n, [
            { token: usdc, balance: 2_500_000n },
            { token: stranger, balance: 5n },
          ]),
        },
        discovered: [
          { chainId: 11155111, address: stranger, symbol: 'FOO', name: 'Foo', decimals: 18 },
        ],
      }),
    );
    expect(home.rows.map((row) => row.symbol)).toEqual(['ETH', 'USDC', 'ETH']);
    expect(home.rows[1]).toMatchObject({ amount: '2.50', listed: true });
    expect(home.hidden.map((row) => row.symbol)).toEqual(['FOO']);
  });

  it('lets a user choice show a hidden token and a hide choice remove a listed one', () => {
    const usdc = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
    const snapshots = {
      '11155111': snapshot(11155111, 0n, [
        { token: usdc, balance: 1_000_000n },
        { token: stranger, balance: 5n },
      ]),
    };
    const discovered = [
      { chainId: 11155111, address: stranger, symbol: 'FOO', name: 'Foo', decimals: 18 },
    ];
    const home = buildHome(
      input({
        snapshots,
        discovered,
        choices: {
          [`11155111:${stranger}`]: 'shown',
          [`11155111:${usdc.toLowerCase()}`]: 'hidden',
        },
      }),
    );
    expect(home.rows.map((row) => row.symbol)).toContain('FOO');
    expect(home.rows.map((row) => row.symbol)).not.toContain('USDC');
    expect(home.hidden.map((row) => row.symbol)).toEqual(['USDC']);
  });

  it('lists a token the user added at zero balance, and ignores a discovered one with no choice', () => {
    const other = '0x2222222222222222222222222222222222222222' as const;
    const snapshots = { '11155111': snapshot(11155111, 0n, []) };
    const discovered = [
      { chainId: 11155111, address: stranger, symbol: 'FOO', name: 'Foo', decimals: 18 },
      { chainId: 11155111, address: other, symbol: 'BAR', name: 'Bar', decimals: 18 },
    ];
    const hiddenOnly = buildHome(
      input({ snapshots, discovered, choices: { [`11155111:${stranger}`]: 'hidden' } }),
    );
    expect(hiddenOnly.hidden.map((row) => row.symbol)).toEqual(['FOO']);
    expect(hiddenOnly.hidden[0]?.balance).toBe(0n);
    const shown = buildHome(
      input({ snapshots, discovered, choices: { [`11155111:${stranger}`]: 'shown' } }),
    );
    expect(shown.rows.map((row) => row.symbol)).toContain('FOO');
    expect(shown.rows.map((row) => row.symbol)).not.toContain('BAR');
    expect(shown.hidden).toEqual([]);
  });

  it('marks the freshest and oldest times and reports unreachable networks', () => {
    const home = buildHome(
      input({
        snapshots: {
          '11155111': snapshot(11155111, 1n, [], now - 5000),
          '84532': snapshot(84532, 1n, [], now - 90_000),
        },
        unreachable: [84532],
      }),
    );
    expect(home.oldestAtMs).toBe(now - 90_000);
    expect(home.unreachableChains).toEqual(['Base Sepolia']);
  });

  it('has no times before the first load', () => {
    const home = buildHome(input());
    expect(home.oldestAtMs).toBeNull();
    expect(home.loaded).toBe(false);
  });
});

describe('buildHome on mainnet', () => {
  const base = input({
    mode: 'mainnet',
    chains: [chainById(1)],
    activeChainId: 1,
    prices,
    snapshots: { '1': snapshot(1, 2n * e18, [{ token: usdcMain, balance: 1_000_000_000n }]) },
  });

  it('totals priced holdings in dollars with the 24 hour change', () => {
    const home = buildHome(base);
    expect(home.hero).toMatchObject({
      kind: 'usd',
      total: '$7,000.00',
      delta: '+$200.00',
      percent: '+3.45%',
      unpriced: 0,
      priceState: 'fresh',
    });
  });

  it('gives each priced row its 24 hour price change and none to a row without yesterday', () => {
    const rows = buildHome(base).rows;
    expect(rows.find((row) => row.symbol === 'ETH')?.change).toEqual({
      text: '+3.45%',
      direction: 'up',
    });
    expect(rows.find((row) => row.symbol === 'USDC')?.change).toBeNull();
  });

  it('marks a falling price as down and an unchanged one as flat, with no sign on zero', () => {
    const entry = (usd: bigint, before: bigint) => ({
      chainId: 1,
      token: null,
      usdE18: usd,
      usd24hAgoE18: before,
    });
    const change = (usd: bigint, before: bigint) =>
      buildHome({ ...base, prices: { asOfMs: now, entries: [entry(usd, before)] } }).rows[0]
        ?.change;
    expect(change(2900n * e18, 3000n * e18)).toEqual({ text: '\u22123.33%', direction: 'down' });
    expect(change(3000n * e18, 3000n * e18)).toEqual({ text: '0.00%', direction: 'flat' });
  });

  it('sorts by dollar value, highest first', () => {
    expect(buildHome(base).rows.map((row) => row.symbol)).toEqual(['ETH', 'USDC']);
  });

  it('excludes unpriced holdings from the total and counts them', () => {
    const home = buildHome({
      ...base,
      prices: {
        asOfMs: now,
        entries: [prices.entries[0] ?? { chainId: 1, token: null, usdE18: 0n, usd24hAgoE18: null }],
      },
    });
    expect(home.hero).toMatchObject({ total: '$6,000.00', unpriced: 1 });
    expect(home.rows.find((row) => row.symbol === 'USDC')?.fiat).toBeNull();
  });

  it('flags prices older than 15 minutes and drops dollars after 24 hours', () => {
    const stale = buildHome({ ...base, nowMs: now + 25 * 60_000 });
    expect(stale.hero).toMatchObject({ kind: 'usd', priceState: 'stale', priceAgeMs: 25 * 60_000 });
    const gone = buildHome({ ...base, nowMs: now + 25 * 60 * 60_000 });
    expect(gone.hero).toMatchObject({ kind: 'usd', priceState: 'unavailable', total: null });
    expect(gone.rows.every((row) => row.fiat === null)).toBe(true);
  });

  it('shows no dollars when prices never loaded', () => {
    const home = buildHome({ ...base, prices: null });
    expect(home.hero).toMatchObject({ kind: 'usd', priceState: 'unavailable', total: null });
  });
});

describe('heldRows', () => {
  it('drops a network coin at zero unless it is the active network, and keeps the rest', () => {
    const home = buildHome(
      input({
        snapshots: {
          '11155111': snapshot(11155111, 0n),
          '84532': snapshot(84532, e18),
        },
      }),
    );
    expect(heldRows(home.rows, 11155111).map((row) => row.chainName)).toEqual([
      'Sepolia',
      'Base Sepolia',
    ]);
    const other = buildHome(
      input({
        activeChainId: 84532,
        snapshots: { '11155111': snapshot(11155111, 0n), '84532': snapshot(84532, e18) },
      }),
    );
    expect(heldRows(other.rows, 84532).map((row) => row.chainName)).toEqual(['Base Sepolia']);
  });
});
