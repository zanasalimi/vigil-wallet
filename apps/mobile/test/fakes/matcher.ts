import { isAddressEqual } from 'viem';

import type { Flag } from '../../src/api/flags';
import type {
  AlertDraft,
  AlertKind,
  AlertLevel,
  ChainAddress,
  OwnCancel,
  WatchedVault,
  WatchView,
} from '../../src/alerts/types';

function alertKey(kind: AlertKind, chainId: number, address: string, nonce: string): string {
  return [kind, String(chainId), address.toLowerCase(), nonce].join('|');
}

const concerns = (list: readonly ChainAddress[], flag: Flag): boolean =>
  list.some(
    (entry) => entry.chainId === flag.chainId && isAddressEqual(entry.address, flag.address),
  );

function vaultOf(flag: Flag, vaults: readonly WatchedVault[]): WatchedVault | undefined {
  return vaults.find(
    (vault) => vault.chainId === flag.chainId && isAddressEqual(vault.safe, flag.address),
  );
}

const text = (value: string | number | null | undefined): string =>
  value === null || value === undefined ? '' : String(value);

function isOwnCancel(flag: Flag, vault: WatchedVault, own: readonly OwnCancel[]): boolean {
  if (flag.facts['change'] !== 'delay_nonce_set') return false;
  const value = text(flag.facts['value']);
  return own.some(
    (cancel) =>
      cancel.chainId === flag.chainId &&
      isAddressEqual(cancel.delay, vault.delay) &&
      cancel.nonce === value,
  );
}

function draftOf(
  flag: Flag,
  kind: AlertKind,
  level: AlertLevel,
  role: AlertDraft['role'],
  nonce: string,
): AlertDraft {
  return {
    key: alertKey(kind, flag.chainId, flag.address, nonce),
    kind,
    level,
    chainId: flag.chainId,
    address: flag.address,
    role,
    nonce,
    flagId: flag.id,
    blockNumber: flag.blockNumber,
    facts: flag.facts,
    count: 1,
  };
}

function matchOne(flag: Flag, view: WatchView, own: readonly OwnCancel[]): AlertDraft | null {
  const contractRole = concerns(view.spenders, flag)
    ? 'spender'
    : concerns(view.tokens, flag)
      ? 'token'
      : null;
  switch (flag.kind) {
    case 'hacked_list':
    case 'transfer_burst':
      return contractRole === null
        ? null
        : draftOf(flag, 'contract_hacked', 'red', contractRole, '');
    case 'proxy_upgrade':
      return contractRole === null
        ? null
        : draftOf(flag, 'contract_upgraded', 'caution', contractRole, '');
    case 'ownership_change':
      return contractRole === null
        ? null
        : draftOf(flag, 'contract_owner_changed', 'caution', contractRole, '');
    case 'vault_tx_queued':
    case 'vault_config_change':
    case 'vault_no_expiry':
    case 'unknown':
      break;
  }

  const vault = vaultOf(flag, view.vaults);
  if (vault === undefined) return null;
  switch (flag.kind) {
    case 'vault_tx_queued': {
      const nonce = text(flag.facts['queue_nonce']);
      return draftOf(
        flag,
        'vault_withdrawal_queued',
        'red',
        'vault',
        nonce === '' ? flag.id : nonce,
      );
    }
    case 'vault_config_change': {
      if (isOwnCancel(flag, vault, own)) return null;
      const change = text(flag.facts['change']);
      const value = text(flag.facts['value']);
      // A cancel moves the Delay's nonce and only the guardian's canceller can do it, so it
      // is worth a note but not a Red alert.
      if (change === 'delay_nonce_set') {
        return draftOf(flag, 'vault_config_changed', 'caution', 'vault', `${change}:${value}`);
      }
      return draftOf(
        flag,
        'vault_config_changed',
        'red',
        'vault',
        change === '' ? flag.id : change,
      );
    }
    case 'vault_no_expiry':
      return draftOf(flag, 'vault_config_changed', 'caution', 'vault', 'no_expiry');
    case 'unknown':
      // A kind this build does not know, on this persona's own vault, reads as the worst case.
      return draftOf(flag, 'vault_config_changed', 'red', 'vault', 'unknown');
  }
}

/**
 * A stand-in for the core's matcher in tests that exercise what the app does with its answer.
 * Production matching is the core's, covered by the core crate's own tests.
 */
export function fakeMatcher(
  flags: readonly Flag[],
  view: WatchView,
  ownCancels: readonly OwnCancel[],
): AlertDraft[] {
  return flags.flatMap((flag) => {
    const draft = matchOne(flag, view, ownCancels);
    return draft === null ? [] : [draft];
  });
}
