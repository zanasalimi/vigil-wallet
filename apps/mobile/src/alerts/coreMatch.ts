import * as core from '@vigil/core-ffi';
import { getAddress } from 'viem';

import type { Flag, FlagFacts, FlagKind } from '../api/flags';
import type {
  AlertDraft,
  AlertKind,
  AlertLevel,
  AlertRole,
  FlagMatcher,
  OwnCancel,
  WatchView,
} from './types';

// Tables are built on call so loading this file never touches the native module.
const kinds = (): Readonly<Record<FlagKind, core.FlagKind>> => ({
  proxy_upgrade: core.FlagKind.ProxyUpgrade,
  ownership_change: core.FlagKind.OwnershipChange,
  transfer_burst: core.FlagKind.TransferBurst,
  hacked_list: core.FlagKind.HackedList,
  vault_tx_queued: core.FlagKind.VaultTxQueued,
  vault_config_change: core.FlagKind.VaultConfigChange,
  vault_no_expiry: core.FlagKind.VaultNoExpiry,
  unknown: core.FlagKind.Unknown,
});

const changes = (): Readonly<Record<string, core.VaultChange>> => ({
  delay_cooldown_set: core.VaultChange.DelayCooldownSet,
  delay_expiration_set: core.VaultChange.DelayExpirationSet,
  delay_nonce_set: core.VaultChange.DelayNonceSet,
  delay_module_enabled: core.VaultChange.DelayModuleEnabled,
  delay_module_disabled: core.VaultChange.DelayModuleDisabled,
  delay_owner_changed: core.VaultChange.DelayOwnerChanged,
  safe_owner_added: core.VaultChange.SafeOwnerAdded,
  safe_owner_removed: core.VaultChange.SafeOwnerRemoved,
  safe_threshold_changed: core.VaultChange.SafeThresholdChanged,
  safe_module_enabled: core.VaultChange.SafeModuleEnabled,
  safe_module_disabled: core.VaultChange.SafeModuleDisabled,
  safe_guard_changed: core.VaultChange.SafeGuardChanged,
  safe_fallback_changed: core.VaultChange.SafeFallbackChanged,
});

const alertKinds = (): Readonly<Record<core.AlertKind, AlertKind>> => ({
  [core.AlertKind.ContractHacked]: 'contract_hacked',
  [core.AlertKind.ContractUpgraded]: 'contract_upgraded',
  [core.AlertKind.ContractOwnerChanged]: 'contract_owner_changed',
  [core.AlertKind.VaultWithdrawalQueued]: 'vault_withdrawal_queued',
  [core.AlertKind.VaultConfigChanged]: 'vault_config_changed',
  [core.AlertKind.UnlimitedApproval]: 'unlimited_approval',
});

const roles = (): Readonly<Record<core.AlertRole, AlertRole>> => ({
  [core.AlertRole.Spender]: 'spender',
  [core.AlertRole.Token]: 'token',
  [core.AlertRole.Vault]: 'vault',
});

const levels = (): Readonly<Record<core.FlagSeverity, AlertLevel>> => ({
  [core.FlagSeverity.Caution]: 'caution',
  [core.FlagSeverity.Red]: 'red',
});

const text = (value: FlagFacts[string] | undefined): string | null =>
  typeof value === 'string' ? value : null;

const count = (value: FlagFacts[string] | undefined): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

/** `null` is a real answer for an implementation ("none"); anything but text or null is not. */
function optionalText(value: FlagFacts[string] | undefined): string | undefined | null {
  if (value === null) return undefined;
  return text(value);
}

function proxyUpgrade(facts: FlagFacts): core.FlagFacts | null {
  const previous = optionalText(facts['previous_implementation']);
  const next = optionalText(facts['new_implementation']);
  if (previous === null || next === null) return null;
  return core.FlagFacts.ProxyUpgrade.new({
    ...(previous === undefined ? {} : { previousImplementation: previous }),
    ...(next === undefined ? {} : { newImplementation: next }),
  });
}

function vaultTxQueued(facts: FlagFacts): core.FlagFacts | null {
  const delayModule = text(facts['delay_module']);
  const queueNonce = text(facts['queue_nonce']);
  const queuedAt = text(facts['queued_at']);
  const txHash = text(facts['tx_hash']);
  const to = text(facts['to']);
  const value = text(facts['value']);
  const operation = count(facts['operation']);
  if (
    delayModule === null ||
    queueNonce === null ||
    queuedAt === null ||
    txHash === null ||
    to === null ||
    value === null ||
    operation === null
  ) {
    return null;
  }
  return core.FlagFacts.VaultTxQueued.new({
    delayModule,
    queueNonce,
    queuedAt,
    txHash,
    to,
    value,
    operation,
  });
}

function vaultConfigChange(facts: FlagFacts): core.FlagFacts | null {
  const delayModule = text(facts['delay_module']);
  const change = text(facts['change']);
  const value =
    facts['value'] === undefined || facts['value'] === null ? undefined : text(facts['value']);
  if (delayModule === null || change === null || value === null) return null;
  return core.FlagFacts.VaultConfigChange.new({
    delayModule,
    change: changes()[change] ?? core.VaultChange.Unknown,
    ...(value === undefined ? {} : { value }),
  });
}

function transferBurst(facts: FlagFacts): core.FlagFacts | null {
  const victims = count(facts['victims']);
  const windowSeconds = count(facts['window_seconds']);
  const recipients = count(facts['recipients']);
  if (victims === null || windowSeconds === null || recipients === null) return null;
  return core.FlagFacts.TransferBurst.new({
    victims,
    windowSeconds: BigInt(windowSeconds),
    recipients,
  });
}

function factsOf(flag: Flag): core.FlagFacts {
  const { facts } = flag;
  const built = (() => {
    switch (flag.kind) {
      case 'hacked_list': {
        const reference = text(facts['reference']);
        return reference === null ? null : core.FlagFacts.HackedList.new({ reference });
      }
      case 'transfer_burst':
        return transferBurst(facts);
      case 'proxy_upgrade':
        return proxyUpgrade(facts);
      case 'ownership_change': {
        const previousOwner = text(facts['previous_owner']);
        const newOwner = text(facts['new_owner']);
        return previousOwner === null || newOwner === null
          ? null
          : core.FlagFacts.OwnershipChange.new({ previousOwner, newOwner });
      }
      case 'vault_tx_queued':
        return vaultTxQueued(facts);
      case 'vault_config_change':
        return vaultConfigChange(facts);
      case 'vault_no_expiry': {
        const delayModule = text(facts['delay_module']);
        return delayModule === null ? null : core.FlagFacts.VaultNoExpiry.new({ delayModule });
      }
      case 'unknown':
        return null;
    }
  })();
  // Facts that do not fit their kind are what the core's own parser would call unspecified; the
  // core then still matches by address and kind, and reads a vault flag as the worst case.
  return built ?? core.FlagFacts.Unspecified.new();
}

function recordOf(flag: Flag): core.FlagRecord {
  return {
    id: flag.id,
    chainId: String(flag.chainId),
    address: flag.address,
    kind: kinds()[flag.kind],
    severity: flag.severity === 'caution' ? core.FlagSeverity.Caution : core.FlagSeverity.Red,
    blockNumber: flag.blockNumber.toString(),
    publishedAt: new Date(flag.publishedAtMs).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    facts: factsOf(flag),
  };
}

function viewOf(view: WatchView): core.WatchView {
  return {
    approvals: view.spenders.map((entry) => ({
      chainId: String(entry.chainId),
      spender: entry.address,
    })),
    tokens: view.tokens.map((entry) => ({ chainId: String(entry.chainId), token: entry.address })),
    vaults: view.vaults.map((vault) => ({
      chainId: String(vault.chainId),
      safe: vault.safe,
      delay: vault.delay,
    })),
  };
}

function cancelOf(cancel: OwnCancel): core.OwnCancel {
  return { chainId: String(cancel.chainId), delay: cancel.delay, nonce: cancel.nonce };
}

function draftOf(draft: core.AlertDraft, flags: ReadonlyMap<string, Flag>): AlertDraft {
  const kind = alertKinds()[draft.kind];
  const role = roles()[draft.role];
  const level = levels()[draft.level];
  const chainId = Number(draft.chainId);
  if (!Number.isSafeInteger(chainId)) throw new Error('The core returned an unreadable alert.');
  return {
    key: draft.key,
    kind,
    level,
    chainId,
    address: getAddress(draft.address),
    role,
    nonce: draft.nonce ?? '',
    ...(draft.token === undefined ? {} : { token: getAddress(draft.token) }),
    flagId: draft.flagId,
    blockNumber: BigInt(draft.blockNumber),
    // The facts are advisory and shown only after a chain read, so the feed's own values
    // are what the screens get; the core decided only that this flag is an alert.
    facts: flags.get(draft.flagId)?.facts ?? {},
    count: draft.count,
  };
}

/** One ERC-20 allowance as the approvals scan stores it. */
export interface ScannedAllowance {
  chainId: number;
  token: string;
  spender: string;
  amount: bigint;
  blockNumber: bigint;
}

const allowanceOf = (entry: ScannedAllowance): core.Allowance => ({
  chainId: String(entry.chainId),
  token: entry.token,
  spender: entry.spender,
  amount: entry.amount.toString(),
  blockNumber: entry.blockNumber.toString(),
});

/**
 * Alerts for unlimited approvals that appeared between two scans of one persona. The core
 * decides what counts as unlimited and as new; nothing here leaves the phone. `previous` is
 * null before the first scan, which the core answers with nothing.
 */
export function coreNewUnlimited(
  previous: readonly ScannedAllowance[] | null,
  current: readonly ScannedAllowance[],
): AlertDraft[] {
  return core
    .newUnlimitedApprovals(previous?.map(allowanceOf), current.map(allowanceOf))
    .map((draft) => draftOf(draft, new Map()));
}

/**
 * The foreground matcher. Whether a flag concerns this persona, how bad it is and how repeats
 * merge is decided by the core, the same code the background wake check runs, so JavaScript can
 * neither drop an alert the core made nor add one it did not.
 */
export function coreMatcher(): FlagMatcher {
  return (flags, view, ownCancels) => {
    const byId = new Map(flags.map((flag) => [flag.id, flag]));
    return core
      .matchFlags(flags.map(recordOf), viewOf(view), ownCancels.map(cancelOf))
      .map((draft) => draftOf(draft, byId));
  };
}
