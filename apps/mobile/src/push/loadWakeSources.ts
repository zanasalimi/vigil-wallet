import Constants from 'expo-constants';

import * as signerModule from '../../modules/signer';
import { readBackendConfig } from '../api/config';
import { fetchFlags } from '../api/flags';
import { nativeProtection } from '../api/nativeProtection';
import { createSender } from '../api/signedRequest';
import { createDeviceNotifications } from './device';
import type { WakeSources } from './wakeDeps';
import { createWakeSources } from './wakeSources';

/**
 * The real inputs of the wake task, built in the headless launch. The request protection and
 * the cursor are the ones the foreground poll uses, so a wake and a poll never differ on the wire.
 */
export function loadWakeSources(): Promise<WakeSources | null> {
  const config = readBackendConfig(Constants.expoConfig?.extra, __DEV__);
  if (config === null) return Promise.resolve(null);
  const send = createSender({
    origin: config.origin,
    protection: nativeProtection(),
    fetch: (url, init) => fetch(url, init),
    nowSeconds: () => Math.floor(Date.now() / 1000),
  });
  return Promise.resolve(
    createWakeSources({
      fetch: (since) => fetchFlags(send, since),
      native: signerModule,
      notifications: createDeviceNotifications().notifications,
    }),
  );
}
