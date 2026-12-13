import { getAddress, isAddress, type Address } from 'viem';

import type { Send, SignedFailure } from '../api/signedRequest';
import type { PushPlatform } from './port';

export type WriteResult = { ok: true } | { ok: false; reason: SignedFailure };

const rejected: WriteResult = { ok: false, reason: 'rejected' };
const printableAscii = /^[\x20-\x7e]{1,512}$/;

/**
 * Registers the install's push token. The body carries the provider, the token and the
 * platform only: no persona, device identifier or address, so the server cannot link anything
 * to a user.
 */
export async function registerPushToken(
  send: Send,
  input: { token: string; platform: PushPlatform },
): Promise<WriteResult> {
  if (!printableAscii.test(input.token)) return rejected;
  const result = await send({
    method: 'POST',
    path: '/v1/push-tokens',
    body: JSON.stringify({ provider: 'expo', token: input.token, platform: input.platform }),
    unsigned: true,
  });
  return result.ok ? { ok: true } : result;
}

export interface VaultWatchInput {
  chainId: number;
  safe: Address;
  delay: Address;
}

/** Adds a vault to the public watch set for 30 days. The entry holds nothing about the caller. */
export async function watchVault(send: Send, input: VaultWatchInput): Promise<WriteResult> {
  if (!isAddress(input.safe) || !isAddress(input.delay)) return rejected;
  const result = await send({
    method: 'POST',
    path: '/v1/vaults/watch',
    body: JSON.stringify({
      chain_id: String(input.chainId),
      safe: getAddress(input.safe),
      delay_module: getAddress(input.delay),
    }),
    unsigned: true,
  });
  return result.ok ? { ok: true } : result;
}
