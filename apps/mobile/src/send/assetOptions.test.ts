import { chainsForMode } from '../chains/chains';
import type { HomeRow } from '../home/model';
import { listedTokensFor } from '../tokens/lists';
import { defaultAsset, sendRows, startNetwork } from './assetOptions';

const ether = 10n ** 18n;
const chains = chainsForMode('testnet');
const sepolia = 11155111;
const base = 84532;
const usdcSepolia = listedTokensFor(sepolia).find((t) => t.symbol === 'USDC');

function home(patch: Partial<HomeRow>): HomeRow {
  return {
    key: `${String(sepolia)}:native`,
    chainId: sepolia,
    chainName: 'Sepolia',
    token: null,
    symbol: 'ETH',
    name: 'Ether',
    displayName: 'Ether',
    decimals: 18,
    balance: ether,
    amount: '1.0000',
    fiat: null,
    fiatE18: null,
    change: null,
    listed: true,
    hiddenReason: null,
    lookalikeOf: null,
    rawName: 'Ether',
    ...patch,
  };
}

describe('sendRows', () => {
  it('puts held assets first with their balances, in the balance format', () => {
    const rows = sendRows([home({ balance: 12_027_540_978_246_458n })], chains);
    expect(rows[0]).toMatchObject({
      section: 'held',
      balance: { text: '0.0120 ETH', fiat: null },
    });
    expect(rows[0]?.unavailable).toBeUndefined();
  });

  it('keeps fiat in its own figure, never inside the balance text', () => {
    const [first] = sendRows([home({ fiat: '$3,000.00', fiatE18: 3000n * ether })], chains);
    expect(first?.balance?.text).not.toContain('$');
    expect(first?.balance?.fiat).toBe('$3,000.00');
  });

  it('orders held assets by fiat value, then by symbol', () => {
    const rows = sendRows(
      [
        home({ key: 'a', symbol: 'AAA', fiatE18: 1n * ether, fiat: '$1' }),
        home({ key: 'b', symbol: 'BBB', fiatE18: 5n * ether, fiat: '$5' }),
        home({ key: 'c', symbol: 'CCC' }),
        home({ key: 'd', symbol: 'ABB' }),
      ],
      [],
    );
    expect(rows.map((r) => r.id)).toEqual(['b', 'a', 'd', 'c']);
  });

  it('lists zero balances as unavailable with the reason in words', () => {
    const rows = sendRows(
      [home({ key: 'z', balance: 0n, symbol: 'ETH', chainId: base, chainName: 'Base Sepolia' })],
      [],
    );
    expect(rows[0]).toMatchObject({ section: 'other', unavailable: 'You have none' });
  });

  it('adds listed tokens the wallet does not hold as unavailable, and only listed ones', () => {
    const rows = sendRows([home({})], chains);
    const unheld = rows.filter((row) => row.section === 'other');
    expect(unheld.length).toBeGreaterThan(0);
    expect(unheld.every((row) => row.unavailable !== undefined)).toBe(true);
    const listed = new Set(
      chains.flatMap((c) => listedTokensFor(c.id).map((t) => `${String(c.id)}:${t.address}`)),
    );
    expect(unheld.every((row) => listed.has(row.id))).toBe(true);
  });

  it('does not list a held token twice', () => {
    if (usdcSepolia === undefined) throw new Error('missing');
    const held = home({
      key: `${String(sepolia)}:${usdcSepolia.address}`,
      token: usdcSepolia.address,
      symbol: 'USDC',
      decimals: 6,
      balance: 5_000_000n,
    });
    const rows = sendRows([held], chains);
    expect(rows.filter((r) => r.symbol === 'USDC' && r.chainId === sepolia)).toHaveLength(1);
    expect(rows.find((r) => r.symbol === 'USDC' && r.chainId === sepolia)?.section).toBe('held');
  });

  it('flags a held token that is not on a list', () => {
    const odd = home({
      key: 'odd',
      token: '0x2222222222222222222222222222222222222222',
      symbol: 'ODD',
      listed: false,
    });
    expect(sendRows([odd], [])[0]).toMatchObject({ section: 'held', unverified: true });
  });
});

describe('startNetwork', () => {
  it('opens on the current network when it holds something', () => {
    const rows = sendRows([home({})], chains);
    expect(startNetwork(rows, sepolia)).toBe(sepolia);
  });

  it('opens on all networks when nothing is held on the current one', () => {
    const rows = sendRows([home({ chainId: base, chainName: 'Base Sepolia', key: 'b' })], chains);
    expect(startNetwork(rows, sepolia)).toBeNull();
  });
});

describe('defaultAsset', () => {
  const coin = home({ balance: 0n });
  const token = (patch: Partial<HomeRow>) =>
    home({
      key: 't',
      token: '0x00000000000000000000000000000000000000cc',
      symbol: 'USDC',
      ...patch,
    });

  it('is the held asset worth the most', () => {
    const eth = home({ fiatE18: 1n * ether });
    const usdc = token({ fiatE18: 5n * ether });
    expect(defaultAsset([eth, usdc])).toBe(usdc);
  });

  it('never starts on an empty coin while a token is held', () => {
    const usdc = token({});
    expect(defaultAsset([coin, usdc])).toBe(usdc);
  });

  it('puts the coin first where nothing has a price', () => {
    const eth = home({});
    expect(defaultAsset([token({}), eth])).toBe(eth);
  });

  it('never picks a hidden, unlisted or lookalike token on its own', () => {
    const rows = [
      coin,
      token({ key: 'a', listed: false }),
      token({ key: 'b', hiddenReason: 'suspicious' }),
      token({ key: 'c', lookalikeOf: 'USDC' }),
    ];
    expect(defaultAsset(rows)).toBe(coin);
  });
});
