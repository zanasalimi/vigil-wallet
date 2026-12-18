import { chainById } from '../chains/chains';
import type { VaultEntry } from '../wallet/vaultEntries';
import type { VaultSummary } from '../vaultbook/types';
import { composeHomeBanners } from './banners';
import { vaultHomeModel, vaultNotices, vaultTileStates } from './vaultHome';

const safe = '0x4Ec9F2a3B1c5D6e7F8091a2B3c4D5e6F70819203';
const now = 1_000_000;

function summary(over: Partial<VaultSummary> = {}): VaultSummary {
  return {
    id: 'v1',
    key: { chainId: 11155111n, safe },
    role: 'owner',
    name: 'My vault',
    peerName: 'Sam',
    peerAddress: safe,
    tokens: [],
    status: 'quiet',
    queue: [],
    delayHours: 24,
    legacyKey: false,
    readAt: now / 1000,
    balance: 5n * 10n ** 17n,
    ...over,
  };
}

function entry(state: VaultEntry['state'] = 'ready'): VaultEntry {
  return {
    kind: 'vault',
    vault: { chainId: 11155111, safe: safe },
    name: 'My vault',
    delay: '24h',
    state,
    owner: null,
  };
}

const base = {
  mode: 'testnet' as const,
  chains: [chainById(11155111), chainById(84532)],
  choices: {},
  prices: null,
  nowMs: now,
};

describe('vaultHomeModel', () => {
  it('shows the vault total and one native holding', () => {
    const model = vaultHomeModel(base, summary());
    expect(model.loaded).toBe(true);
    expect(model.hero).toMatchObject({ kind: 'native' });
    expect(model.rows).toHaveLength(1);
    expect(model.rows[0]?.balance).toBe(5n * 10n ** 17n);
  });

  it('is not loaded before the first read', () => {
    expect(vaultHomeModel(base, summary({ balance: null })).loaded).toBe(false);
    expect(vaultHomeModel(base, undefined).loaded).toBe(false);
  });
});

describe('vaultTileStates', () => {
  it('turns everything on for a ready vault with funds', () => {
    const tiles = vaultTileStates({ entry: entry(), summary: summary(), offline: false });
    expect(tiles.disabled).toEqual({
      withdraw: false,
      receive: false,
      topUp: false,
      details: false,
    });
    expect(tiles.withdrawReason).toBeNull();
  });

  it('turns off Withdraw, Receive and Top up on a mismatch, but keeps Details', () => {
    const tiles = vaultTileStates({ entry: entry('mismatch'), summary: summary(), offline: false });
    expect(tiles.mismatch).toBe(true);
    expect(tiles.disabled).toEqual({ withdraw: true, receive: true, topUp: true, details: false });
  });

  it('says why Withdraw is off offline, without a guardian and when empty', () => {
    expect(
      vaultTileStates({ entry: entry(), summary: summary(), offline: true }).withdrawReason,
    ).toBe('Connect to the internet to start a withdrawal.');
    expect(
      vaultTileStates({
        entry: entry(),
        summary: summary({ status: 'no-guardian' }),
        offline: false,
      }).withdrawReason,
    ).toBe('Add a guardian to withdraw.');
    const empty = vaultTileStates({
      entry: entry(),
      summary: summary({ balance: 0n }),
      offline: false,
    });
    expect(empty.withdrawReason).toBe('Add funds to start a withdrawal.');
    expect(empty.disabled.withdraw).toBe(true);
    expect(empty.disabled.receive).toBe(false);
  });
});

describe('vaultNotices', () => {
  const ready = vaultTileStates({ entry: entry(), summary: summary(), offline: false });

  it('has nothing for a quiet vault', () => {
    expect(vaultNotices(summary(), ready, now / 1000)).toEqual([]);
  });

  it('counts the waiting withdrawals and the time left', () => {
    const waiting = summary({
      status: 'waiting',
      queue: [{ nonce: 1n, value: 1n, to: safe, readyAt: now / 1000 + 86_340 }],
    });
    const [banner] = vaultNotices(waiting, ready, now / 1000);
    expect(banner?.title).toBe('1 withdrawal waiting');
    expect(banner?.message).toBe('Ready in 23 h 59 min.');
  });

  it('says a due withdrawal is ready, and puts a mismatch first', () => {
    const due = summary({
      queue: [{ nonce: 1n, value: 1n, to: safe, readyAt: now / 1000 - 5 }],
    });
    const bad = vaultTileStates({ entry: entry('mismatch'), summary: due, offline: false });
    const notices = vaultNotices(due, bad, now / 1000);
    expect(notices.map((notice) => notice.id)).toEqual(['vault-mismatch', 'vault-waiting']);
    expect(notices[1]?.message).toBe('Ready to release.');
  });
});

describe('a vault on Home', () => {
  const common = {
    alerts: [],
    protection: null,
    approvals: { count: 2, signature: 's' },
    backedUp: false,
    mainnetNetwork: null,
    delayNote: false,
    unreachable: [],
    offline: false,
    offlineSince: null,
  };

  it('leaves out the approvals and phrase backup notices that belong to a wallet', () => {
    const ids = composeHomeBanners({ ...common, vaultNotices: [] }).map((spec) => spec.id);
    expect(ids).not.toContain('backup');
    expect(ids).not.toContain('approvals');
    const wallet = composeHomeBanners(common).map((spec) => spec.id);
    expect(wallet).toContain('backup');
    expect(wallet).toContain('approvals');
  });
});
