import { isAddressEqual } from 'viem';

import { permit2 } from '../approvals/confirm';
import { shortAddress } from '../approvals/rows';
import { alertsCopy } from '../copy/alerts';
import { findListedToken } from '../tokens/lists';
import type { Alert } from './types';

export interface AlertPresentation {
  title: string;
  body: string;
  tone: 'critical' | 'warning';
}

/** What the chain says this alert puts at risk, in token units already formatted. */
export interface AtRisk {
  amount: string;
  symbol: string;
}

/**
 * Names come only from lists compiled into the app, never from the feed: a hostile feed
 * could otherwise put any words on a Red alert. Anything else is the short address.
 */
export function nameOf(alert: Pick<Alert, 'address' | 'chainId' | 'role'>): string {
  if (alert.role === 'token') {
    const listed = findListedToken(alert.chainId, alert.address);
    if (listed !== undefined) return listed.symbol;
  }
  if (isAddressEqual(alert.address, permit2)) return 'Permit2';
  return shortAddress(alert.address);
}

/** The victim count from the feed, used only as a count and only when it is a whole number. */
export function victimsOf(alert: Pick<Alert, 'facts'>): number | null {
  const value = alert.facts['victims'];
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

export function presentAlert(alert: Alert, atRisk: AtRisk | null): AlertPresentation {
  const name = nameOf(alert);
  switch (alert.kind) {
    case 'contract_hacked': {
      const burst = victimsOf(alert) !== null;
      return {
        title: burst ? alertsCopy.red.burstTitle(name) : alertsCopy.red.listTitle(name),
        body:
          atRisk === null
            ? alertsCopy.red.bodyUnknown
            : alertsCopy.red.body(atRisk.amount, atRisk.symbol),
        tone: 'critical',
      };
    }
    case 'contract_upgraded':
      return alert.role === 'token'
        ? {
            title: alertsCopy.caution.tokenTitle(name),
            body: alertsCopy.caution.tokenBody,
            tone: 'warning',
          }
        : {
            title: alertsCopy.caution.upgradedTitle(name),
            body: alertsCopy.caution.upgradedBody,
            tone: 'warning',
          };
    case 'contract_owner_changed':
      return {
        title: alertsCopy.caution.ownerTitle(name),
        body: alertsCopy.caution.ownerBody,
        tone: 'warning',
      };
    case 'vault_withdrawal_queued':
      return {
        title: alertsCopy.vault.queuedTitle,
        body: alertsCopy.vault.queuedBody,
        tone: 'critical',
      };
    case 'unlimited_approval': {
      const listed =
        alert.token === undefined ? undefined : findListedToken(alert.chainId, alert.token);
      return {
        title: alertsCopy.unlimited.title,
        body: alertsCopy.unlimited.body(name, listed?.symbol ?? alertsCopy.unlimited.anyToken),
        tone: 'warning',
      };
    }
    case 'vault_config_changed':
      return alert.nonce.startsWith('delay_nonce_set')
        ? {
            title: alertsCopy.vault.cancelledTitle,
            body: alertsCopy.vault.cancelledBody,
            tone: 'warning',
          }
        : {
            title: alertsCopy.vault.configTitle,
            body: alertsCopy.vault.configBody,
            tone: alert.level === 'red' ? 'critical' : 'warning',
          };
  }
}
