import * as Clipboard from 'expo-clipboard';
import { Linking, Share } from 'react-native';

import { markOwnSheet } from '../shell/ownSheet';
import { withSystemUi } from '../shell/systemUi';
import type { PlatformServices } from '../wallet/services';

/** A copied address is not a secret, but it should not sit on the clipboard for good. */
export const clipboardClearMs = 60_000;

export function createPlatform(): PlatformServices {
  return {
    copyText: async (text) => {
      await Clipboard.setStringAsync(text);
      setTimeout(() => {
        // Only clear what this app put there; never wipe something the user copied since.
        void Clipboard.getStringAsync().then((current) =>
          current === text ? Clipboard.setStringAsync('') : false,
        );
      }, clipboardClearMs);
    },
    readText: () => Clipboard.getStringAsync(),
    shareText: async (text) => {
      markOwnSheet();
      await withSystemUi(() => Share.share({ message: text }));
    },
    openSystemSettings: () => {
      void Linking.openSettings();
    },
  };
}
