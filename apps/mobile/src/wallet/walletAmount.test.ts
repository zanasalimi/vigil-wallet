import { chainById } from '../chains/chains';
import type { BalanceSnapshot } from '../balances/types';
import type { PriceSnapshot } from '../prices/prices';
import type { HomeInput } from '../home/model';
import { staleAfterMs, walletAmount } from './walletAmount';

const me = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const e18 = 10n ** 18n;
const now = 1_000_000_000;

function snapshot(chainId: number, native: bigint, atMs = now): BalanceSnapshot {
  return {
    chainId,
    account: me,
    native,
    nativeAgreement: 'agree',
    tokens: [],
    blockNumber: 1n,
    atMs,
  };
}

const prices: PriceSnapshot = {
  asOfMs: now,
  entries: [{ chainId: 1, token: null, usdE18: 3000n * e18, usd24hAgoE18: null }],
};

const base: HomeInput = {
  mode: 'testnet',
  chains: [chainById(84532)],
  activeChainId: 84532,
  snapshots: {},
  discovered: [],
  choices: {},
  prices: null,
  nowMs: now,
  unreachable: [],
};

describe('walletAmount', () => {
  it('is none when nothing was read', () => {
    expect(walletAmount(base)).toEqual({ kind: 'none' });
  });

  it('is failed when nothing was read and the network does not answer', () => {
    expect(walletAmount({ ...base, unreachable: [84532] })).toEqual({ kind: 'failed' });
  });

  it('shows the native total on a test network', () => {
    const out = walletAmount({ ...base, snapshots: { '84532': snapshot(84532, e18 * 2n) } });
    expect(out).toEqual({ kind: 'ready', text: '2.0000 ETH' });
  });

  it('shows the fiat total on mainnet', () => {
    const out = walletAmount({
      ...base,
      mode: 'mainnet',
      chains: [chainById(1)],
      activeChainId: 1,
      prices,
      snapshots: { '1': snapshot(1, e18) },
    });
    expect(out).toEqual({ kind: 'ready', text: '$3,000.00' });
  });

  it('is none on mainnet while there are no prices', () => {
    const out = walletAmount({
      ...base,
      mode: 'mainnet',
      chains: [chainById(1)],
      activeChainId: 1,
      snapshots: { '1': snapshot(1, e18) },
    });
    expect(out).toEqual({ kind: 'none' });
  });

  it('says how old a read is once it is older than 15 minutes', () => {
    const atMs = now - 20 * 60_000;
    const out = walletAmount({ ...base, snapshots: { '84532': snapshot(84532, e18, atMs) } });
    expect(out).toEqual({ kind: 'stale', text: '1.0000 ETH', minutes: 20 });
    expect(staleAfterMs).toBe(15 * 60_000);
  });
});
