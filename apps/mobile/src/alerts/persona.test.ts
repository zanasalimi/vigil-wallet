import type { WalletId } from '../../modules/signer';
import { walletIdOf } from '../../test/fakes/wallets';
import type { Address } from 'viem';

import type { Flag } from '../api/flags';
import { fakeMatcher } from '../../test/fakes/matcher';
import { emptyPersona, type PersonaData } from '../store/persona';
import { emptyInstallFlags, mergeFlags } from './cache';
import { matchPersona, watchViewOf } from './persona';
import { emptyAlerts, type FlagMatcher } from './types';

const spender = '0x52908400098527886E0F7030069857D2E4169EE7' as const;
const token = '0xdAC17F958D2ee523a2206206994597C13D831ec7' as const;
const me = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed' as const;

function flag(id: number, overrides: Partial<Flag> = {}): Flag {
  return {
    id: String(id),
    chainId: 1,
    address: spender,
    kind: 'hacked_list',
    severity: 'red',
    blockNumber: 1n,
    publishedAtMs: id,
    facts: {},
    ...overrides,
  };
}

const persona: PersonaData = {
  ...emptyPersona,
  approvals: {
    '1:me': {
      chainId: 1,
      account: me,
      records: [
        {
          token,
          spender,
          standard: 'erc20',
          amount: 5n,
          tokenId: null,
          blockNumber: 1n,
          approvedAtMs: null,
        },
      ],
      risk: [],
      toBlock: 1n,
      headBlock: 1n,
      atMs: 1,
    },
  },
  balances: {
    '1:me': {
      chainId: 1,
      account: me,
      native: 0n,
      nativeAgreement: 'agree',
      tokens: [{ token, balance: 3n }],
      blockNumber: 1n,
      atMs: 1,
    },
  },
};

describe('watchViewOf', () => {
  it('collects spenders, held tokens and the contracts this persona has used', () => {
    const view = watchViewOf(persona, []);
    expect(view.spenders).toContainEqual({ chainId: 1, address: spender });
    expect(view.tokens).toContainEqual({ chainId: 1, address: token });
  });

  it('ignores a token held at zero and keeps vaults as given', () => {
    const empty: PersonaData = {
      ...persona,
      balances: {
        '1:me': {
          ...(persona.balances['1:me'] ?? (null as never)),
          tokens: [{ token, balance: 0n }],
        },
      },
    };
    expect(watchViewOf(empty, []).tokens).toEqual([{ chainId: 1, address: token }]);
    const vault = { chainId: 84532, safe: spender, delay: token };
    expect(watchViewOf(persona, [vault]).vaults).toEqual([vault]);
  });

  it('is empty for a persona with nothing', () => {
    expect(watchViewOf(emptyPersona, [])).toEqual({ spenders: [], tokens: [], vaults: [] });
  });
});

describe('matchPersona with several wallets', () => {
  const other = '0x00000000000000000000000000000000000000a2' as const;
  const walletA = walletIdOf(1);
  const walletB = walletIdOf(2);
  const snapshotOf = (account: Address, walletId: WalletId) => ({
    ...(persona.approvals['1:me'] ?? (null as never)),
    account,
    walletId,
  });
  const both: PersonaData = {
    ...persona,
    approvals: { '1:a': snapshotOf(me, walletA), '1:b': snapshotOf(other, walletB) },
  };
  const cache = mergeFlags(emptyInstallFlags, [flag(1)], '1');
  const run = (data: PersonaData) =>
    matchPersona({
      cache,
      alerts: emptyAlerts,
      persona: data,
      vaults: [],
      match: fakeMatcher,
      nowMs: 5,
    });

  it('makes one alert per wallet that approved the flagged spender, each carrying its wallet', () => {
    const items = run(both).data.items;
    expect(items.map((alert) => alert.walletId).sort((x, y) => Number(x) - Number(y))).toEqual([
      walletA,
      walletB,
    ]);
    expect(new Set(items.map((alert) => alert.key)).size).toBe(2);
  });

  it('makes an alert only for the wallet that approved it', () => {
    const only: PersonaData = { ...persona, approvals: { '1:b': snapshotOf(other, walletB) } };
    expect(run(only).data.items.map((alert) => alert.walletId)).toEqual([walletB]);
  });

  it('leaves the wallet out when the approval was stored before wallets were told apart', () => {
    const legacy: PersonaData = {
      ...persona,
      approvals: { '1:me': persona.approvals['1:me'] ?? (null as never) },
    };
    expect(run(legacy).data.items[0]?.walletId).toBeUndefined();
  });
});

describe('matchPersona', () => {
  const cache = mergeFlags(emptyInstallFlags, [flag(1), flag(2, { address: me })], '2');

  it('matches only what concerns the open persona and moves its watermark', () => {
    const result = matchPersona({
      cache,
      alerts: emptyAlerts,
      persona,
      vaults: [],
      match: fakeMatcher,
      nowMs: 5,
    });
    expect(result.data.items.map((alert) => alert.flagId)).toEqual(['1']);
    expect(result.data.watermark).toBe(2n);
    expect(result.notify).toHaveLength(1);
  });

  it('gives a persona with nothing the same cache and no alerts', () => {
    const result = matchPersona({
      cache,
      alerts: emptyAlerts,
      persona: emptyPersona,
      vaults: [],
      match: fakeMatcher,
      nowMs: 5,
    });
    expect(result.data.items).toEqual([]);
    expect(result.data.watermark).toBe(2n);
  });

  it('reads only flags past the watermark', () => {
    const first = matchPersona({
      cache,
      alerts: emptyAlerts,
      persona,
      vaults: [],
      match: fakeMatcher,
      nowMs: 5,
    });
    const again = matchPersona({
      cache,
      alerts: first.data,
      persona,
      vaults: [],
      match: fakeMatcher,
      nowMs: 6,
    });
    expect(again.notify).toEqual([]);
    expect(again.data.items[0]?.count).toBe(1);
  });

  it('says alerts may be missing when the cache let go of flags this persona never saw', () => {
    const lossy = { ...cache, droppedThrough: 10n };
    const seen = { ...emptyAlerts, watermark: 5n };
    expect(
      matchPersona({
        cache: lossy,
        alerts: seen,
        persona,
        vaults: [],
        match: fakeMatcher,
        nowMs: 1,
      }).data.missed,
    ).toBe(true);
  });

  it('does not call a brand new persona behind', () => {
    const lossy = { ...cache, droppedThrough: 10n };
    expect(
      matchPersona({
        cache: lossy,
        alerts: emptyAlerts,
        persona,
        vaults: [],
        match: fakeMatcher,
        nowMs: 1,
      }).data.missed,
    ).toBe(false);
  });

  it('keeps the watermark when the cache is empty', () => {
    const seen = { ...emptyAlerts, watermark: 5n };
    const result = matchPersona({
      cache: emptyInstallFlags,
      alerts: seen,
      persona,
      vaults: [],
      match: fakeMatcher,
      nowMs: 1,
    });
    expect(result.data.watermark).toBe(5n);
  });
  it('gives the matcher only the flags past the watermark, and makes alerts of nothing but its drafts', () => {
    const match = jest.fn<ReturnType<FlagMatcher>, Parameters<FlagMatcher>>(() => []);
    const seen = { ...emptyAlerts, watermark: 1n };
    const result = matchPersona({ cache, alerts: seen, persona, vaults: [], match, nowMs: 5 });
    expect(match.mock.calls[0]?.[0].map((item) => item.id)).toEqual(['2']);
    expect(match.mock.calls[0]?.[1].spenders).toEqual([{ chainId: 1, address: spender }]);
    expect(result.data.items).toEqual([]);
    expect(result.data.watermark).toBe(2n);
  });

  it('passes on what the matcher cannot decide: a throw leaves the watermark where it was', () => {
    const match = (): never => {
      throw new Error('core unavailable');
    };
    expect(() =>
      matchPersona({ cache, alerts: emptyAlerts, persona, vaults: [], match, nowMs: 5 }),
    ).toThrow('core unavailable');
  });
});
