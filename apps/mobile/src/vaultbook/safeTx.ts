import type { SafeTxInput } from '../../modules/signer';
import type { SafeTxFields } from '../signing/native';

/** How long the guardian has to answer a release. The signer stamps the request with the same window. */
export const releaseWindowMs = 240_000;

/** What the signer takes: decimal strings and lowercase hex without a prefix. */
export function safeTxInput(tx: SafeTxFields): SafeTxInput {
  return {
    safe: tx.safe,
    to: tx.to,
    value: tx.value.toString(),
    data: tx.data.slice(2).toLowerCase(),
    operation: tx.operation,
    nonce: tx.nonce.toString(),
  };
}
