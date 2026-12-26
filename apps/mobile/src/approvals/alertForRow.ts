import { isAddressEqual } from 'viem';

import type { Alert } from '../alerts/types';
import type { ApprovalRow } from './rows';

/**
 * The open alert about the app an approval was given to, if there is one. The kit sends a tap on
 * such a row to the alert's own page, where the whole story and the revoke live.
 */
export function alertForRow(row: ApprovalRow, alerts: readonly Alert[]): Alert | null {
  return (
    alerts.find(
      (alert) =>
        alert.state === 'open' &&
        alert.role === 'spender' &&
        alert.chainId === row.chainId &&
        isAddressEqual(alert.address, row.spender),
    ) ?? null
  );
}
