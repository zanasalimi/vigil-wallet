import type { Flag } from '../api/flags';
import { alertKey, matchFlags } from './match';
import type { WatchView } from './types';

const spender = '0x52908400098527886E0F7030069857D2E4169EE7';
const token = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
const safe = '0x8d6F9d2d0d1a5ea6C1E0c1B0a1B2C3D4e5F60718';
const delay = '0x1111111111111111111111111111111111111111' as const;
const other = '0x2222222222222222222222222222222222222222' as const;

const view: WatchView = {
  spenders: [{ chainId: 1, address: spender }],
  tokens: [{ chainId: 1, address: token }],
  vaults: [{ chainId: 84532, safe, delay }],
};

function flag(overrides: Partial<Flag>): Flag {
  return {
    id: '10',
    chainId: 1,
    address: spender,
    kind: 'hacked_list',
    severity: 'red',
    blockNumber: 100n,
    publishedAtMs: 0,
    facts: {},
    ...overrides,
  };
}

describe('matchFlags', () => {
  it('raises a red alert for a hacked spender this persona approved', () => {
    const drafts = matchFlags([flag({})], view, []);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({
      kind: 'contract_hacked',
      level: 'red',
      role: 'spender',
      chainId: 1,
      key: alertKey('contract_hacked', 1, spender, ''),
    });
  });

  it('matches case-insensitively', () => {
    const lower = flag({ address: spender.toLowerCase() as Flag['address'] });
    expect(matchFlags([lower], view, [])).toHaveLength(1);
  });

  it('raises the same alert for a burst on a held token', () => {
    const drafts = matchFlags([flag({ address: token, kind: 'transfer_burst' })], view, []);
    expect(drafts[0]).toMatchObject({ kind: 'contract_hacked', role: 'token', level: 'red' });
  });

  it('ignores a flag on another chain or another address', () => {
    expect(matchFlags([flag({ chainId: 10 })], view, [])).toEqual([]);
    expect(matchFlags([flag({ address: other })], view, [])).toEqual([]);
  });

  it('treats an upgrade and an owner change as caution', () => {
    const drafts = matchFlags(
      [
        flag({ id: '11', kind: 'proxy_upgrade', severity: 'caution' }),
        flag({ id: '12', kind: 'ownership_change', severity: 'caution' }),
      ],
      view,
      [],
    );
    expect(drafts.map((draft) => [draft.kind, draft.level])).toEqual([
      ['contract_upgraded', 'caution'],
      ['contract_owner_changed', 'caution'],
    ]);
  });

  it('never raises a vault alert for a vault this persona does not own', () => {
    const queued = flag({ chainId: 84532, address: other, kind: 'vault_tx_queued' });
    expect(matchFlags([queued], view, [])).toEqual([]);
    expect(
      matchFlags([flag({ chainId: 1, address: safe, kind: 'vault_tx_queued' })], view, []),
    ).toEqual([]);
  });

  it('keeps one alert per queued withdrawal', () => {
    const queued = (id: string, nonce: string) =>
      flag({
        id,
        chainId: 84532,
        address: safe,
        kind: 'vault_tx_queued',
        facts: { queue_nonce: nonce },
      });
    const drafts = matchFlags([queued('20', '5'), queued('21', '6')], view, []);
    expect(drafts.map((draft) => [draft.kind, draft.level, draft.nonce])).toEqual([
      ['vault_withdrawal_queued', 'red', '5'],
      ['vault_withdrawal_queued', 'red', '6'],
    ]);
    expect(new Set(drafts.map((draft) => draft.key)).size).toBe(2);
  });

  it('reads an unknown kind on a matching vault as red and ignores it elsewhere', () => {
    const unknown = flag({ chainId: 84532, address: safe, kind: 'unknown' });
    expect(matchFlags([unknown], view, [])[0]).toMatchObject({
      kind: 'vault_config_changed',
      level: 'red',
    });
    expect(matchFlags([flag({ kind: 'unknown' })], view, [])).toEqual([]);
  });

  it('raises a red config alert for a settings change', () => {
    const change = flag({
      chainId: 84532,
      address: safe,
      kind: 'vault_config_change',
      facts: { delay_module: delay, change: 'safe_owner_added', value: null },
    });
    expect(matchFlags([change], view, [])[0]).toMatchObject({
      kind: 'vault_config_changed',
      level: 'red',
      nonce: 'safe_owner_added',
    });
  });

  describe('the guardian cancelling', () => {
    const nonceSet = flag({
      chainId: 84532,
      address: safe,
      kind: 'vault_config_change',
      facts: { delay_module: delay, change: 'delay_nonce_set', value: '7' },
    });

    it('raises nothing for a cancel this persona made itself', () => {
      const own = [{ chainId: 84532, delay, nonce: '7' }];
      expect(matchFlags([nonceSet], view, own)).toEqual([]);
    });

    it('raises only a caution for a cancel it did not make', () => {
      expect(matchFlags([nonceSet], view, [])[0]).toMatchObject({
        kind: 'vault_config_changed',
        level: 'caution',
      });
    });

    it('does not excuse a cancel to another nonce or another module', () => {
      expect(matchFlags([nonceSet], view, [{ chainId: 84532, delay, nonce: '6' }])).toHaveLength(1);
      expect(
        matchFlags([nonceSet], view, [{ chainId: 84532, delay: other, nonce: '7' }]),
      ).toHaveLength(1);
    });
  });

  it('flags a vault whose queue never expires as a caution', () => {
    const noExpiry = flag({ chainId: 84532, address: safe, kind: 'vault_no_expiry' });
    expect(matchFlags([noExpiry], view, [])[0]).toMatchObject({
      kind: 'vault_config_changed',
      level: 'caution',
    });
  });

  it('is deterministic and keeps the order of the feed', () => {
    const feed = [flag({ id: '1' }), flag({ id: '2', kind: 'transfer_burst' })];
    expect(matchFlags(feed, view, [])).toEqual(matchFlags(feed, view, []));
    expect(matchFlags(feed, view, []).map((draft) => draft.flagId)).toEqual(['1', '2']);
  });
});
