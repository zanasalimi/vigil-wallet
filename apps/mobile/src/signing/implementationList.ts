import { getAddress, isAddress } from 'viem';

import type { ProxyImplementation } from './implementation';

const maxEntries = 128;

/**
 * The `implementations` of a verified simulation body. Entries that are not address pairs
 * are left out; the core has already verified the whole body, so this only reads it.
 */
export function parseImplementations(body: Uint8Array): ProxyImplementation[] {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(body));
    const list = (parsed as { implementations?: unknown } | null)?.implementations;
    if (!Array.isArray(list)) return [];
    return list.slice(0, maxEntries).flatMap((entry: unknown) => {
      const { proxy, implementation, kind } = (entry ?? {}) as Record<string, unknown>;
      return typeof proxy === 'string' &&
        typeof implementation === 'string' &&
        isAddress(proxy, { strict: false }) &&
        isAddress(implementation, { strict: false })
        ? [
            {
              proxy: getAddress(proxy),
              implementation: getAddress(implementation),
              ...(kind === 'delegation' ? { kind } : {}),
            },
          ]
        : [];
    });
  } catch {
    return [];
  }
}
