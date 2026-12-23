import { expectedDays, maxAlerts, type Alert, type AlertDraft, type AlertsData } from './types';

const dayMs = 86_400_000;

export interface ApplyResult {
  data: AlertsData;
  /** Alerts that are new or got worse, which are the only ones worth telling the user about. */
  notify: readonly Alert[];
}

function expectedUntil(data: AlertsData, key: string, nowMs: number): number | null {
  const found = data.expected.find((entry) => entry.key === key);
  return found !== undefined && found.untilMs > nowMs ? found.untilMs : null;
}

function trim(items: readonly Alert[]): Alert[] {
  if (items.length <= maxAlerts) return [...items];
  const handled = items
    .filter((alert) => alert.state !== 'open')
    .sort((a, b) => a.lastSeenMs - b.lastSeenMs);
  const drop = new Set<string>();
  let over = items.length - maxAlerts;
  for (const alert of handled) {
    if (over === 0) break;
    drop.add(alert.key);
    over -= 1;
  }
  if (over > 0) {
    const open = items
      .filter((alert) => alert.state === 'open')
      .sort((a, b) => a.lastSeenMs - b.lastSeenMs);
    for (const alert of open) {
      if (over === 0) break;
      drop.add(alert.key);
      over -= 1;
    }
  }
  return items.filter((alert) => !drop.has(alert.key));
}

/**
 * Merges matched flags into the alert list. A repeat of a key adds to its count and nothing
 * else; a caution that comes back as red upgrades in place and asks to be shown again.
 */
export function applyDrafts(
  data: AlertsData,
  drafts: readonly AlertDraft[],
  nowMs: number,
): ApplyResult {
  let items = [...data.items];
  const notify: Alert[] = [];
  for (const draft of drafts) {
    const at = items.findIndex((alert) => alert.key === draft.key);
    const existing = items[at];
    if (existing === undefined) {
      const until = draft.level === 'caution' ? expectedUntil(data, draft.key, nowMs) : null;
      const created: Alert = {
        ...draft,
        state: until === null ? 'open' : 'expected',
        count: draft.count,
        firstSeenMs: nowMs,
        lastSeenMs: nowMs,
        handledAtMs: null,
        expectedUntilMs: until,
      };
      items = [created, ...items];
      if (until === null) notify.push(created);
      continue;
    }
    const worse = existing.level === 'caution' && draft.level === 'red';
    const merged: Alert = {
      ...existing,
      level: worse ? 'red' : existing.level,
      flagId: draft.flagId,
      blockNumber: draft.blockNumber,
      facts: draft.facts,
      count: existing.count + draft.count,
      lastSeenMs: nowMs,
      ...(worse ? { state: 'open', handledAtMs: null, expectedUntilMs: null } : {}),
    };
    items[at] = merged;
    if (worse) notify.push(merged);
  }
  return { data: { ...data, items: trim(items) }, notify };
}

const stopPrefix = 'delay_nonce_set:';

const isStop = (alert: Alert): boolean =>
  alert.kind === 'vault_config_changed' && alert.nonce.startsWith(stopPrefix);

/**
 * Whether a vault has open queued-withdrawal alerts and a stop alert, so its Delay counters are
 * worth reading from the chain: only that read may close the queued ones.
 */
export function vaultsToSettle(
  data: AlertsData,
  stoppedHere: ReadonlySet<string> = new Set(),
): ReadonlySet<string> {
  const stopped = new Set([
    ...stoppedHere,
    ...data.items.filter(isStop).map((alert) => vaultAlertKey(alert.chainId, alert.address)),
  ]);
  return new Set(
    data.items
      .filter((alert) => alert.kind === 'vault_withdrawal_queued' && alert.state === 'open')
      .map((alert) => vaultAlertKey(alert.chainId, alert.address))
      .filter((key) => stopped.has(key)),
  );
}

/**
 * Closes the open queued-withdrawal alerts of a vault that a stop took out of the queue. The
 * stop alert only says a stop happened, and a server could forge its number; the counter that
 * decides is `txNonce`, read from the chain and agreed by two sources. Without a stop alert
 * nothing closes: an item that left the queue on its own may have been paid out, and that must
 * stay in front of the owner. `stoppedHere` holds the vaults this phone stopped itself: a
 * guardian's own stop brings it no stop alert.
 */
export function closeStopped(
  data: AlertsData,
  vault: { chainId: number; address: string; txNonce: bigint },
  nowMs: number,
  stoppedHere: ReadonlySet<string> = new Set(),
): AlertsData {
  const key = vaultAlertKey(vault.chainId, vault.address);
  if (!vaultsToSettle(data, stoppedHere).has(key)) return data;
  const items = data.items.map((alert) => {
    if (alert.kind !== 'vault_withdrawal_queued' || alert.state !== 'open') return alert;
    if (vaultAlertKey(alert.chainId, alert.address) !== key || !/^\d+$/.test(alert.nonce)) {
      return alert;
    }
    if (BigInt(alert.nonce) >= vault.txNonce) return alert;
    return { ...alert, state: 'resolved' as const, handledAtMs: nowMs };
  });
  return items.some((alert, at) => alert !== data.items[at]) ? { ...data, items } : data;
}

function update(data: AlertsData, key: string, change: (alert: Alert) => Alert | null): AlertsData {
  const at = data.items.findIndex((alert) => alert.key === key);
  const found = data.items[at];
  if (found === undefined) return data;
  const next = change(found);
  if (next === null) return data;
  const items = [...data.items];
  items[at] = next;
  return { ...data, items };
}

const sameVaultChange = (a: Alert, b: Alert) =>
  a.kind === 'vault_config_changed' &&
  b.kind === 'vault_config_changed' &&
  a.chainId === b.chainId &&
  a.address.toLowerCase() === b.address.toLowerCase();

/**
 * Handles one alert. Changes to one vault's settings are shown as a single card, so handling the
 * card handles every open change of that vault, or the others would come straight back.
 */
export function acknowledge(data: AlertsData, key: string, nowMs: number): AlertsData {
  const target = data.items.find((alert) => alert.key === key);
  if (target === undefined) return data;
  return {
    ...data,
    items: data.items.map((alert) =>
      alert.key === key || (alert.state === 'open' && sameVaultChange(alert, target))
        ? { ...alert, state: 'acknowledged', handledAtMs: nowMs }
        : alert,
    ),
  };
}

/**
 * One card per vault for its setting changes: the newest change leads, and the others count as
 * repeats. Four identical cards that differ only by a nonce tell the reader nothing more than one.
 */
export function groupVaultChanges(alerts: readonly Alert[]): Alert[] {
  const out: Alert[] = [];
  for (const alert of alerts) {
    const at = out.findIndex((kept) => sameVaultChange(kept, alert));
    const kept = out[at];
    if (kept === undefined) {
      out.push(alert);
      continue;
    }
    const lead = alert.lastSeenMs > kept.lastSeenMs ? alert : kept;
    out[at] = {
      ...lead,
      count: kept.count + alert.count,
      firstSeenMs: Math.min(kept.firstSeenMs, alert.firstSeenMs),
    };
  }
  return out;
}

/** One vault, the same way for an alert's address and a vault's safe: network and lower-case address. */
export const vaultAlertKey = (chainId: number | bigint, address: string): string =>
  `${String(chainId)}:${address.toLowerCase()}`;

/** The newest open alert about one vault, which the vault's own screen points to. */
export function openVaultAlert(
  data: AlertsData,
  chainId: number | bigint,
  address: string,
): Alert | undefined {
  const wanted = vaultAlertKey(chainId, address);
  return data.items
    .filter(
      (alert) =>
        alert.state === 'open' &&
        alert.role === 'vault' &&
        vaultAlertKey(alert.chainId, alert.address) === wanted,
    )
    .sort((a, b) => b.lastSeenMs - a.lastSeenMs)[0];
}

/** The vaults with an open alert about them, so a list never calls one of them quiet. */
export function vaultsWithOpenAlerts(data: AlertsData): ReadonlySet<string> {
  return new Set(
    data.items
      // A queued withdrawal is already on the card as the queue read from the chain; calling
      // it a settings change would name the wrong thing.
      .filter(
        (alert) =>
          alert.state === 'open' &&
          alert.role === 'vault' &&
          alert.kind !== 'vault_withdrawal_queued',
      )
      .map((alert) => vaultAlertKey(alert.chainId, alert.address)),
  );
}

export function resolveAlert(data: AlertsData, key: string, nowMs: number): AlertsData {
  return update(data, key, (alert) => ({ ...alert, state: 'resolved', handledAtMs: nowMs }));
}

/** Only a caution can be expected; a red or vault alert is acknowledged, never suppressed. */
export function markExpected(data: AlertsData, key: string, nowMs: number): AlertsData {
  const target = data.items.find((alert) => alert.key === key);
  if (target?.level !== 'caution' || target.role === 'vault') return data;
  const untilMs = nowMs + expectedDays * dayMs;
  const next = update(data, key, (alert) => ({
    ...alert,
    state: 'expected',
    handledAtMs: nowMs,
    expectedUntilMs: untilMs,
  }));
  return {
    ...next,
    expected: [...next.expected.filter((entry) => entry.key !== key), { key, untilMs }],
  };
}

export function undoExpected(data: AlertsData, key: string): AlertsData {
  const next = update(data, key, (alert) =>
    alert.state === 'expected'
      ? { ...alert, state: 'open', handledAtMs: null, expectedUntilMs: null }
      : null,
  );
  return { ...next, expected: next.expected.filter((entry) => entry.key !== key) };
}

/** Brings back every caution whose 30 days are over. Returns the same object when nothing ended. */
export function expireExpected(data: AlertsData, nowMs: number): AlertsData {
  const ended = data.expected.filter((entry) => entry.untilMs <= nowMs);
  if (ended.length === 0) return data;
  return {
    ...data,
    items: data.items.map((alert) =>
      alert.state === 'expected' && ended.some((entry) => entry.key === alert.key)
        ? { ...alert, state: 'open', handledAtMs: null, expectedUntilMs: null }
        : alert,
    ),
    expected: data.expected.filter((entry) => entry.untilMs > nowMs),
  };
}

/** Open alerts, red before caution and newest first inside each. */
export function openAlerts(data: AlertsData): Alert[] {
  return data.items
    .filter((alert) => alert.state === 'open')
    .sort((a, b) => {
      if (a.level !== b.level) return a.level === 'red' ? -1 : 1;
      return b.lastSeenMs - a.lastSeenMs;
    });
}

/** Everything not open, newest first. */
export function handledAlerts(data: AlertsData): Alert[] {
  return data.items
    .filter((alert) => alert.state !== 'open')
    .sort((a, b) => (b.handledAtMs ?? b.lastSeenMs) - (a.handledAtMs ?? a.lastSeenMs));
}

/**
 * Changes only when an alert about one of the persona's vaults comes or goes, such as a
 * withdrawal queued or stopped from the other phone. Vault screens read the chain again on it.
 */
export function vaultNews(data: AlertsData): string {
  return data.items
    .filter((alert) => alert.role === 'vault')
    .map((alert) => alert.key)
    .join(',');
}
