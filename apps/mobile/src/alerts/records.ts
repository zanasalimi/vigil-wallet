import { isAddressEqual, type Address } from 'viem';

import type { ApprovalRecord } from '../approvals/types';
import type { PersonaData } from '../store/persona';
import type { Alert } from './types';

/** The stored grants a spender alert is about: this account's approvals to the flagged address. */
export function approvalRecordsOf(
  persona: PersonaData,
  alert: Pick<Alert, 'chainId' | 'address'>,
  account: Address,
): ApprovalRecord[] {
  const found: ApprovalRecord[] = [];
  for (const snapshot of Object.values(persona.approvals)) {
    if (snapshot.chainId !== alert.chainId || !isAddressEqual(snapshot.account, account)) continue;
    for (const record of snapshot.records) {
      if (isAddressEqual(record.spender, alert.address)) found.push(record);
    }
  }
  return found;
}
