import { getAddress, isHex } from 'viem';

import type { ApprovalNote } from '../signing/types';
import type { ApprovalEvent } from '../store/persona';

/** The Activity record of an approval a dapp asked for, from what the signing service reported. */
export function approvalEventOf(account: string, note: ApprovalNote, nowMs: number): ApprovalEvent {
  const hash = note.hash !== null && isHex(note.hash) ? note.hash : null;
  return {
    id:
      hash ?? `blocked:${String(nowMs)}:${note.token.toLowerCase()}:${note.spender.toLowerCase()}`,
    outcome: note.outcome,
    chainId: note.chainId,
    from: getAddress(account),
    token: getAddress(note.token),
    symbol: note.symbol,
    decimals: note.decimals,
    spender: getAddress(note.spender),
    amount: note.amount,
    limited: note.limited,
    atMs: nowMs,
    hash,
    // A grant waits for its receipt; a block never reached the network, so nothing is left to wait for.
    status: note.outcome === 'granted' ? 'pending' : 'not-sent',
    feePaid: null,
  };
}
