import type { WakeSources } from './wakeDeps';

/**
 * The install's flag cache, salt and union filter live in storage the native signer does not
 * expose to JavaScript yet, so a background wake has nothing to match against. Returning null
 * keeps it quiet instead of guessing; the foreground poll still catches up on the next open.
 */
export function loadWakeSources(): Promise<WakeSources | null> {
  return Promise.resolve(null);
}
