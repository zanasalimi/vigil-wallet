jest.mock('@vigil/core-ffi', () => {
  const kind = (names: readonly string[]) =>
    Object.fromEntries(names.map((name, index) => [name, index]));
  const fact = (tag: string) => ({ new: (inner?: unknown) => ({ tag, inner }) });
  return {
    FlagKind: kind([
      'ProxyUpgrade',
      'OwnershipChange',
      'TransferBurst',
      'HackedList',
      'VaultTxQueued',
      'VaultConfigChange',
      'VaultNoExpiry',
      'Unknown',
    ]),
    FlagSeverity: kind(['Caution', 'Red']),
    VaultChange: kind(['DelayCooldownSet', 'DelayNonceSet', 'SafeOwnerAdded', 'Unknown']),
    AlertKind: kind([
      'ContractHacked',
      'ContractUpgraded',
      'ContractOwnerChanged',
      'VaultWithdrawalQueued',
      'VaultConfigChanged',
      'UnlimitedApproval',
    ]),
    AlertRole: kind(['Spender', 'Token', 'Vault']),
    FlagFacts: {
      Unspecified: fact('Unspecified'),
      HackedList: fact('HackedList'),
      TransferBurst: fact('TransferBurst'),
      ProxyUpgrade: fact('ProxyUpgrade'),
      OwnershipChange: fact('OwnershipChange'),
      VaultTxQueued: fact('VaultTxQueued'),
      VaultConfigChange: fact('VaultConfigChange'),
      VaultNoExpiry: fact('VaultNoExpiry'),
    },
    matchFlags: jest.fn(),
    newUnlimitedApprovals: jest.fn(),
  };
});

import * as core from '@vigil/core-ffi';

import type { Flag } from '../api/flags';
import { coreMatcher, coreNewUnlimited } from './coreMatch';
import type { WatchView } from './types';

const mockMatch = jest.mocked(core.matchFlags);
const mockUnlimited = jest.mocked(core.newUnlimitedApprovals);
const spender = '0x52908400098527886E0F7030069857D2E4169EE7';
const safe = '0x8d6F9d2d0d1a5ea6C1E0c1B0a1B2C3D4e5F60718';
const delay = '0x1111111111111111111111111111111111111111';
const view: WatchView = {
  spenders: [{ chainId: 1, address: spender }],
  tokens: [{ chainId: 10, address: delay }],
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
    publishedAtMs: Date.UTC(2026, 11, 8, 10, 0, 0),
    facts: { reference: 'exploit-2026-12' },
    ...overrides,
  };
}

function draft(overrides: Partial<core.AlertDraft>): core.AlertDraft {
  return {
    key: 'contract_hacked|1|0x52908400098527886e0f7030069857d2e4169ee7|',
    kind: core.AlertKind.ContractHacked,
    level: core.FlagSeverity.Red,
    chainId: '1',
    address: spender,
    role: core.AlertRole.Spender,
    flagId: '10',
    blockNumber: '100',
    facts: core.FlagFacts.Unspecified.new(),
    count: 1,
    ...overrides,
  };
}

describe('coreMatcher', () => {
  beforeEach(() => {
    mockMatch.mockReset();
    mockMatch.mockReturnValue([]);
  });

  it('hands the core the records, the view and the own cancels, and nothing is decided here', () => {
    coreMatcher()([flag({})], view, [{ chainId: 84532, delay, nonce: '7' }]);
    const [records, watch, cancels] = mockMatch.mock.calls[0] ?? [];
    expect(records).toEqual([
      {
        id: '10',
        chainId: '1',
        address: spender,
        kind: core.FlagKind.HackedList,
        severity: core.FlagSeverity.Red,
        blockNumber: '100',
        publishedAt: '2026-12-08T10:00:00Z',
        facts: { tag: 'HackedList', inner: { reference: 'exploit-2026-12' } },
      },
    ]);
    expect(watch).toEqual({
      approvals: [{ chainId: '1', spender }],
      tokens: [{ chainId: '10', token: delay }],
      vaults: [{ chainId: '84532', safe, delay }],
    });
    expect(cancels).toEqual([{ chainId: '84532', delay, nonce: '7' }]);
  });

  it('lets a core failure through, so the watermark stays and nothing is dropped', () => {
    mockMatch.mockImplementation(() => {
      throw new Error('internal');
    });
    expect(() => coreMatcher()([flag({})], view, [])).toThrow();
  });

  it('returns exactly the drafts the core made, with the flag facts the screens read', () => {
    mockMatch.mockReturnValue([draft({ count: 3 })]);
    const result = coreMatcher()([flag({})], view, []);
    expect(result).toEqual([
      {
        key: 'contract_hacked|1|0x52908400098527886e0f7030069857d2e4169ee7|',
        kind: 'contract_hacked',
        level: 'red',
        chainId: 1,
        address: spender,
        role: 'spender',
        nonce: '',
        flagId: '10',
        blockNumber: 100n,
        facts: { reference: 'exploit-2026-12' },
        count: 3,
      },
    ]);
  });

  it('maps every alert kind, role and level the core can answer with', () => {
    mockMatch.mockReturnValue([
      draft({
        kind: core.AlertKind.VaultConfigChanged,
        role: core.AlertRole.Vault,
        level: core.FlagSeverity.Caution,
        nonce: 'delay_nonce_set:6',
      }),
      draft({ kind: core.AlertKind.ContractUpgraded, role: core.AlertRole.Token }),
    ]);
    const [first, second] = coreMatcher()([flag({})], view, []);
    expect(first).toMatchObject({
      kind: 'vault_config_changed',
      role: 'vault',
      level: 'caution',
      nonce: 'delay_nonce_set:6',
    });
    expect(second).toMatchObject({ kind: 'contract_upgraded', role: 'token' });
  });

  it('keeps no facts when the draft names a flag that was not passed in', () => {
    mockMatch.mockReturnValue([draft({ flagId: '99' })]);
    expect(coreMatcher()([flag({})], view, [])[0]?.facts).toEqual({});
  });

  it('converts each kind of facts the way the core reads them', () => {
    const facts = (kind: Flag['kind'], values: Flag['facts']) => {
      mockMatch.mockClear();
      coreMatcher()([flag({ kind, facts: values })], view, []);
      return mockMatch.mock.calls[0]?.[0][0]?.facts;
    };
    expect(facts('transfer_burst', { victims: 31, window_seconds: 240, recipients: 2 })).toEqual({
      tag: 'TransferBurst',
      inner: { victims: 31, windowSeconds: BigInt(240), recipients: 2 },
    });
    expect(
      facts('proxy_upgrade', { previous_implementation: null, new_implementation: delay }),
    ).toEqual({
      tag: 'ProxyUpgrade',
      inner: { newImplementation: delay },
    });
    expect(facts('ownership_change', { previous_owner: safe, new_owner: delay })).toEqual({
      tag: 'OwnershipChange',
      inner: { previousOwner: safe, newOwner: delay },
    });
    expect(
      facts('vault_tx_queued', {
        delay_module: delay,
        queue_nonce: '7',
        queued_at: '1765188000',
        tx_hash: 'ab'.repeat(32),
        to: safe,
        value: '2',
        operation: 0,
      }),
    ).toEqual({
      tag: 'VaultTxQueued',
      inner: {
        delayModule: delay,
        queueNonce: '7',
        queuedAt: '1765188000',
        txHash: 'ab'.repeat(32),
        to: safe,
        value: '2',
        operation: 0,
      },
    });
    expect(
      facts('vault_config_change', { delay_module: delay, change: 'delay_nonce_set', value: '6' }),
    ).toEqual({
      tag: 'VaultConfigChange',
      inner: { delayModule: delay, change: core.VaultChange.DelayNonceSet, value: '6' },
    });
    expect(facts('vault_config_change', { delay_module: delay, change: 'something_new' })).toEqual({
      tag: 'VaultConfigChange',
      inner: { delayModule: delay, change: core.VaultChange.Unknown },
    });
    expect(facts('vault_no_expiry', { delay_module: delay })).toEqual({
      tag: 'VaultNoExpiry',
      inner: { delayModule: delay },
    });
  });

  it('reads facts that do not fit their kind as unspecified, and leaves the call to the core', () => {
    const only = (kind: Flag['kind'], values: Flag['facts']) => {
      mockMatch.mockClear();
      coreMatcher()([flag({ kind, facts: values })], view, []);
      return mockMatch.mock.calls[0]?.[0][0]?.facts;
    };
    expect(only('vault_tx_queued', { delay_module: delay })).toEqual({
      tag: 'Unspecified',
      inner: undefined,
    });
    expect(only('hacked_list', {})).toEqual({ tag: 'Unspecified', inner: undefined });
    expect(only('unknown', { anything: 'x' })).toEqual({ tag: 'Unspecified', inner: undefined });
    expect(only('transfer_burst', { victims: -1, window_seconds: 1, recipients: 1 })).toEqual({
      tag: 'Unspecified',
      inner: undefined,
    });
  });

  it('cannot invent an alert: a draft the core did not return is never added', () => {
    mockMatch.mockReturnValue([]);
    expect(coreMatcher()([flag({})], view, [])).toEqual([]);
  });

  it('refuses a draft it cannot read rather than guessing, which the caller sees as a throw', () => {
    mockMatch.mockReturnValue([draft({ chainId: 'not a number' })]);
    expect(() => coreMatcher()([flag({})], view, [])).toThrow();
  });
});

describe('coreNewUnlimited', () => {
  const token = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
  const scanned = { chainId: 1, token, spender, amount: 2n ** 255n, blockNumber: 21_000_000n };

  it('hands the core both scans as decimal strings and reads its draft', () => {
    mockUnlimited.mockReturnValue([
      draft({
        key: 'unlimited_approval|1|0x52908400098527886e0f7030069857d2e4169ee7|0xdac17f958d2ee523a2206206994597c13d831ec7',
        kind: core.AlertKind.UnlimitedApproval,
        level: core.FlagSeverity.Caution,
        role: core.AlertRole.Spender,
        token: token.toLowerCase(),
      }),
    ]);
    const drafts = coreNewUnlimited(null, [scanned]);
    expect(mockUnlimited).toHaveBeenCalledWith(undefined, [
      {
        chainId: '1',
        token,
        spender,
        amount: (2n ** 255n).toString(),
        blockNumber: '21000000',
      },
    ]);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ kind: 'unlimited_approval', level: 'caution', token });
  });

  it('says nothing when the core finds nothing', () => {
    mockUnlimited.mockReturnValue([]);
    expect(coreNewUnlimited([scanned], [scanned])).toEqual([]);
  });
});
