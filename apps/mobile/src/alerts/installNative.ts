import type { FeedPageInput, FilterEntryInput } from '../../modules/signer';
import type { FeedEnvelope } from '../api/flags';
import { base64, toHex } from '../api/encoding';
import type { InstallStorage } from './cache';
import type { ChainAddress } from './types';

/** The install-level calls of the native signer, so tests need no native module. */
export interface NativeInstall {
  installFlagsLoad(): Promise<string | null>;
  installFlagsSave(text: string): Promise<void>;
  wakeMatches(pages: FeedPageInput[]): Promise<boolean>;
  updateFilter(previousInserts: string, entries: FilterEntryInput[]): Promise<string>;
  decoyAddress(index: number): Promise<string>;
}

/** The install's flag cache in the signer's fixed-size storage, readable while the app is locked. */
export function nativeInstallStorage(
  native: Pick<NativeInstall, 'installFlagsLoad' | 'installFlagsSave'>,
): InstallStorage {
  return {
    load: async () => {
      const text = await native.installFlagsLoad();
      return text === null || text === '' ? null : text;
    },
    save: async (text) => {
      await native.installFlagsSave(text);
    },
  };
}

/**
 * Asks the core whether anything in the fetched pages concerns this install. The filter and its
 * salt stay native. A failure counts as no match: an answer that cannot be checked never raises
 * an alert, and the foreground poll catches up on the next open.
 */
export function nativeWakeMatcher(
  native: Pick<NativeInstall, 'wakeMatches'>,
): (pages: readonly FeedEnvelope[]) => Promise<boolean> {
  return async (pages) => {
    if (pages.length === 0) return false;
    try {
      return await native.wakeMatches(
        pages.map((page) => ({
          envelope: base64(page.envelope),
          requestHash: toHex(page.requestHash),
        })),
      );
    } catch {
      return false;
    }
  };
}

/** Moves one persona's share of the union filter; returns the inserts to keep in its own store. */
export interface FilterPort {
  update(previousInserts: string, entries: readonly ChainAddress[]): Promise<string>;
}

export function nativeFilterPort(native: Pick<NativeInstall, 'updateFilter'>): FilterPort {
  return {
    update: async (previousInserts, entries) =>
      native.updateFilter(
        previousInserts,
        entries.map((entry) => ({ chainId: String(entry.chainId), address: entry.address })),
      ),
  };
}
