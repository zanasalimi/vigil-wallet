import {
  acknowledge,
  applyDrafts,
  closeStopped,
  expireExpected,
  groupVaultChanges,
  markExpected,
  openAlerts,
  resolveAlert,
  undoExpected,
  vaultAlertKey,
  vaultNews,
  openVaultAlert,
  vaultsWithOpenAlerts,
  vaultsToSettle,
} from './state';
import { emptyAlerts, maxAlerts, type AlertDraft, type AlertsData } from './types';

const day = 86_400_000;

function draft(overrides: Partial<AlertDraft> = {}): AlertDraft {
  return {
    key: 'contract_hacked|1|0xabc|',
    kind: 'contract_hacked',
    level: 'red',
    chainId: 1,
    address: '0x52908400098527886E0F7030069857D2E4169EE7',
    role: 'spender',
    nonce: '',
    flagId: '10',
    blockNumber: 100n,
    facts: {},
    count: 1,
    ...overrides,
  };
}

const caution = (overrides: Partial<AlertDraft> = {}) =>
  draft({
    key: 'contract_upgraded|1|0xabc|',
    kind: 'contract_upgraded',
    level: 'caution',
    ...overrides,
  });

describe('applyDrafts', () => {
  it('keeps the count the core merged within one batch and adds it to a repeat', () => {
    const first = applyDrafts(emptyAlerts, [draft({ count: 3 })], 1000);
    expect(first.data.items[0]?.count).toBe(3);
    const second = applyDrafts(first.data, [draft({ count: 2 })], 2000);
    expect(second.data.items[0]?.count).toBe(5);
  });

  it('adds an open alert and says it is worth a notification', () => {
    const result = applyDrafts(emptyAlerts, [draft()], 1000);
    expect(result.data.items).toHaveLength(1);
    expect(result.data.items[0]).toMatchObject({ state: 'open', count: 1, firstSeenMs: 1000 });
    expect(result.notify.map((alert) => alert.key)).toEqual([draft().key]);
  });

  it('merges a repeat into one card without notifying again', () => {
    const first = applyDrafts(emptyAlerts, [draft()], 1000).data;
    const second = applyDrafts(first, [draft({ flagId: '11' })], 2000);
    expect(second.data.items).toHaveLength(1);
    expect(second.data.items[0]).toMatchObject({ count: 2, lastSeenMs: 2000, firstSeenMs: 1000 });
    expect(second.notify).toEqual([]);
  });

  it('upgrades a caution that becomes red in place and notifies again', () => {
    const key = 'contract_hacked|1|0xabc|';
    const first = applyDrafts(emptyAlerts, [draft({ key, level: 'caution' })], 1000).data;
    const second = applyDrafts(first, [draft({ key, level: 'red' })], 2000);
    expect(second.data.items).toHaveLength(1);
    expect(second.data.items[0]).toMatchObject({ level: 'red', state: 'open', count: 2 });
    expect(second.notify).toHaveLength(1);
  });

  it('reopens an acknowledged caution that becomes red', () => {
    const key = 'contract_hacked|1|0xabc|';
    let data = applyDrafts(emptyAlerts, [draft({ key, level: 'caution' })], 1000).data;
    data = acknowledge(data, key, 1500);
    const next = applyDrafts(data, [draft({ key, level: 'red' })], 2000);
    expect(next.data.items[0]?.state).toBe('open');
  });

  it('keeps an acknowledged red alert acknowledged when it repeats', () => {
    let data = applyDrafts(emptyAlerts, [draft()], 1000).data;
    data = acknowledge(data, draft().key, 1500);
    const next = applyDrafts(data, [draft({ flagId: '12' })], 2000);
    expect(next.data.items[0]?.state).toBe('acknowledged');
    expect(next.notify).toEqual([]);
  });

  it('files a caution that is expected as expected, and never a red one', () => {
    let data = applyDrafts(emptyAlerts, [caution()], 1000).data;
    data = markExpected(data, caution().key, 1000);
    const again = applyDrafts(data, [caution({ flagId: '30' })], 2000);
    expect(again.data.items[0]?.state).toBe('expected');
    expect(again.notify).toEqual([]);

    const red = applyDrafts(
      { ...emptyAlerts, expected: [{ key: draft().key, untilMs: 10 * day }] },
      [draft()],
      2000,
    );
    expect(red.data.items[0]?.state).toBe('open');
  });

  it('keeps at most 200 alerts and drops the oldest handled ones first', () => {
    const many: AlertDraft[] = Array.from({ length: maxAlerts + 5 }, (_unused, index) =>
      draft({ key: `contract_hacked|1|0x${String(index)}|`, flagId: String(index) }),
    );
    let data: AlertsData = applyDrafts(emptyAlerts, many.slice(0, 100), 1000).data;
    data = acknowledge(data, many[0]?.key ?? '', 1100);
    data = applyDrafts(data, many.slice(100), 2000).data;
    expect(data.items).toHaveLength(maxAlerts);
    expect(data.items.some((alert) => alert.key === many[0]?.key)).toBe(false);
    expect(data.items.some((alert) => alert.key === many[1]?.key)).toBe(true);
  });
});

describe('acknowledge and resolve', () => {
  it('acknowledges one alert', () => {
    const data = applyDrafts(emptyAlerts, [draft()], 1000).data;
    const next = acknowledge(data, draft().key, 3000);
    expect(next.items[0]).toMatchObject({ state: 'acknowledged', handledAtMs: 3000 });
  });

  it('resolves an alert once the exposure reads zero', () => {
    const data = applyDrafts(emptyAlerts, [draft()], 1000).data;
    expect(resolveAlert(data, draft().key, 3000).items[0]?.state).toBe('resolved');
  });

  it('leaves unknown keys alone', () => {
    expect(acknowledge(emptyAlerts, 'nope', 1)).toBe(emptyAlerts);
  });
});

const change = (nonce: string, overrides: Partial<AlertDraft> = {}) =>
  draft({
    key: `vault_config_changed|1|0xv|${nonce}`,
    kind: 'vault_config_changed',
    level: 'red',
    role: 'vault',
    address: '0x1111111111111111111111111111111111111111',
    nonce,
    ...overrides,
  });

describe('vault setting changes', () => {
  const four = [change('1'), change('2'), change('3'), change('4')];

  it('shows several changes of one vault as one card with the times added up', () => {
    let data = emptyAlerts;
    four.forEach((one, at) => {
      data = applyDrafts(data, [one], 1000 + at).data;
    });
    const grouped = groupVaultChanges(openAlerts(data));
    expect(grouped).toHaveLength(1);
    expect(grouped[0]).toMatchObject({ key: four[3]?.key, count: 4, lastSeenMs: 1003 });
  });

  it('keeps changes of different vaults apart and leaves other kinds alone', () => {
    let data = applyDrafts(
      emptyAlerts,
      [
        change('1'),
        change('1', { key: 'x', address: '0x2222222222222222222222222222222222222222' }),
        draft(),
      ],
      1000,
    ).data;
    data = applyDrafts(data, [], 1000).data;
    expect(groupVaultChanges(openAlerts(data))).toHaveLength(3);
  });

  it('handles every change of the vault when one is handled', () => {
    let data = emptyAlerts;
    four.forEach((one, at) => {
      data = applyDrafts(data, [one], 1000 + at).data;
    });
    const next = acknowledge(data, four[3]?.key ?? '', 5000);
    expect(next.items.every((alert) => alert.state === 'acknowledged')).toBe(true);
  });

  it('does not touch another vault or a hack alert when one change is handled', () => {
    let data = applyDrafts(emptyAlerts, [change('1'), draft()], 1000).data;
    data = acknowledge(data, change('1').key, 2000);
    expect(data.items.find((alert) => alert.kind === 'contract_hacked')?.state).toBe('open');
  });
});

describe('expected', () => {
  it('hides a caution for 30 days and can be undone', () => {
    const data = applyDrafts(emptyAlerts, [caution()], 1000).data;
    const hidden = markExpected(data, caution().key, 5000);
    expect(hidden.items[0]).toMatchObject({ state: 'expected', expectedUntilMs: 5000 + 30 * day });
    expect(hidden.expected).toEqual([{ key: caution().key, untilMs: 5000 + 30 * day }]);

    const back = undoExpected(hidden, caution().key);
    expect(back.items[0]?.state).toBe('open');
    expect(back.expected).toEqual([]);
  });

  it('refuses a red alert, which can be acknowledged but never suppressed', () => {
    const data = applyDrafts(emptyAlerts, [draft()], 1000).data;
    expect(markExpected(data, draft().key, 5000)).toBe(data);
  });

  it('reopens an expected alert when the 30 days end', () => {
    let data = applyDrafts(emptyAlerts, [caution()], 1000).data;
    data = markExpected(data, caution().key, 5000);
    expect(expireExpected(data, 5000 + 29 * day)).toBe(data);
    const later = expireExpected(data, 5000 + 31 * day);
    expect(later.items[0]?.state).toBe('open');
    expect(later.expected).toEqual([]);
  });
});

describe('openAlerts', () => {
  it('lists open alerts, red first then newest', () => {
    let data = applyDrafts(emptyAlerts, [caution({ flagId: '1' })], 1000).data;
    data = applyDrafts(data, [draft({ key: 'x|1|0x9|', flagId: '2' })], 2000).data;
    data = applyDrafts(data, [draft({ key: 'x|1|0x8|', flagId: '3' })], 3000).data;
    expect(openAlerts(data).map((alert) => alert.flagId)).toEqual(['3', '2', '1']);
  });
});

describe('a stop on the chain', () => {
  const vault = '0x1111111111111111111111111111111111111111' as const;
  const queued = (nonce: string) =>
    draft({
      key: `vault_withdrawal_queued|84532|${vault}|${nonce}`,
      kind: 'vault_withdrawal_queued',
      level: 'red',
      role: 'vault',
      chainId: 84532,
      address: vault,
      nonce,
    });
  const stopped = (upTo: string, address: `0x${string}` = vault) =>
    draft({
      key: `vault_config_changed|84532|${address}|delay_nonce_set:${upTo}`,
      kind: 'vault_config_changed',
      level: 'caution',
      role: 'vault',
      chainId: 84532,
      address,
      nonce: `delay_nonce_set:${upTo}`,
    });
  const stateOf = (data: AlertsData, nonce: string) =>
    data.items.find((alert) => alert.kind === 'vault_withdrawal_queued' && alert.nonce === nonce)
      ?.state;

  it('closes only what the chain counter shows stopped, never on the flag number alone', () => {
    let data = applyDrafts(emptyAlerts, [queued('0'), queued('1')], 1000).data;
    // A forged or wrong number in the stop flag closes nothing by itself.
    data = applyDrafts(data, [stopped('99999999')], 2000).data;
    expect(stateOf(data, '0')).toBe('open');
    data = closeStopped(data, { chainId: 84532, address: vault, txNonce: 1n }, 3000);
    expect(stateOf(data, '0')).toBe('resolved');
    expect(stateOf(data, '1')).toBe('open');
  });

  it('closes nothing without a stop, since the item may have been paid out', () => {
    const data = applyDrafts(emptyAlerts, [queued('0')], 1000).data;
    expect(vaultsToSettle(data).size).toBe(0);
    const after = closeStopped(data, { chainId: 84532, address: vault, txNonce: 5n }, 2000);
    expect(stateOf(after, '0')).toBe('open');
  });

  it('leaves another vault alone', () => {
    let data = applyDrafts(emptyAlerts, [queued('0')], 1000).data;
    data = applyDrafts(
      data,
      [stopped('5', '0x2222222222222222222222222222222222222222')],
      2000,
    ).data;
    expect(vaultsToSettle(data).size).toBe(0);
    data = closeStopped(data, { chainId: 84532, address: vault, txNonce: 5n }, 3000);
    expect(stateOf(data, '0')).toBe('open');
  });
});

describe('vaultNews', () => {
  it('changes with the vault alerts and with nothing else', () => {
    const withSpender = applyDrafts(emptyAlerts, [draft()], 0).data;
    expect(vaultNews(withSpender)).toBe(vaultNews(emptyAlerts));
    const stopped = draft({
      key: 'vault_config_changed|84532|0xd|delay_nonce_set:6',
      kind: 'vault_config_changed',
      role: 'vault',
    });
    const withStop = applyDrafts(withSpender, [stopped], 0).data;
    expect(vaultNews(withStop)).not.toBe(vaultNews(withSpender));
    expect(vaultNews(acknowledge(withStop, stopped.key, 1))).toBe(vaultNews(withStop));
  });
});

describe('openVaultAlert', () => {
  const vault = '0x1111111111111111111111111111111111111111';

  it('finds the newest open alert about one vault, whatever the address case', () => {
    const data = applyDrafts(emptyAlerts, [change('1')], 1000).data;
    const newer = applyDrafts(data, [change('2')], 2000).data;
    expect(openVaultAlert(newer, 1, vault.toUpperCase())?.nonce).toBe('2');
  });

  it('is undefined once the alert is handled, for another vault or for another network', () => {
    const data = applyDrafts(emptyAlerts, [change('1')], 1000).data;
    expect(openVaultAlert(acknowledge(data, change('1').key, 2000), 1, vault)).toBeUndefined();
    expect(openVaultAlert(data, 1, '0x2222222222222222222222222222222222222222')).toBeUndefined();
    expect(openVaultAlert(data, 10, vault)).toBeUndefined();
  });
});

describe('vaultsWithOpenAlerts', () => {
  const vault = '0x1111111111111111111111111111111111111111';

  it('names the vaults that have an open alert, by network and lower-case address', () => {
    const data = applyDrafts(emptyAlerts, [change('1')], 1000).data;
    expect([...vaultsWithOpenAlerts(data)]).toEqual([vaultAlertKey(1, vault.toUpperCase())]);
    expect(vaultAlertKey(1n, vault)).toBe(vaultAlertKey(1, vault));
  });

  it('drops a vault once its alerts are handled', () => {
    const first = applyDrafts(emptyAlerts, [change('1')], 1000).data;
    const data = acknowledge(first, change('1').key, 2000);
    expect(vaultsWithOpenAlerts(data).size).toBe(0);
  });

  it('leaves a queued withdrawal to the queue read from the chain', () => {
    const queued = change('7', {
      key: 'vault_withdrawal_queued|1|0xv|7',
      kind: 'vault_withdrawal_queued',
    });
    const data = applyDrafts(emptyAlerts, [queued], 1000).data;
    expect(vaultsWithOpenAlerts(data).size).toBe(0);
  });

  it('ignores alerts that are not about a vault', () => {
    const data = applyDrafts(emptyAlerts, [draft()], 1000).data;
    expect(vaultsWithOpenAlerts(data).size).toBe(0);
  });
});
