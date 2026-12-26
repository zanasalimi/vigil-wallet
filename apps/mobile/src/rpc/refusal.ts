import { BaseError, decodeErrorResult, type Hex } from 'viem';

import { sanitizeLimited } from '../text/sanitize';

const revertSelector = '0x08c379a0';
const maxReasonLength = 120;

const refusal =
  /revert|insufficient funds|out ?of ?funds|gas required exceeds|out of gas|invalid opcode/i;

/** Whether a call or an estimate failed because the chain would refuse the call, rather than the node. */
export function refusedByChain(error: unknown): boolean {
  const said = (cause: unknown): boolean => {
    const { code, message, details } = cause as {
      code?: unknown;
      message?: unknown;
      details?: unknown;
    };
    if (code === 3) return true;
    return [message, details].some((text) => typeof text === 'string' && refusal.test(text));
  };
  if (revertReason(error) !== null) return true;
  if (error instanceof BaseError) return error.walk(said) !== null;
  return typeof error === 'object' && error !== null && said(error);
}

/** The `Error(string)` text of a revert, sanitised and capped, or null. */
export function revertReason(error: unknown): string | null {
  if (!(error instanceof BaseError)) return null;
  const found = error.walk((cause) => {
    const data = (cause as { data?: unknown }).data;
    return typeof data === 'string' && data.startsWith(revertSelector);
  });
  const data = (found as { data?: unknown } | null)?.data;
  if (typeof data !== 'string') return null;
  try {
    const decoded = decodeErrorResult({
      abi: [{ type: 'error', name: 'Error', inputs: [{ type: 'string', name: 'message' }] }],
      data: data as Hex,
    });
    const message = decoded.args[0];
    return sanitizeLimited(message, maxReasonLength).text;
  } catch {
    return null;
  }
}
