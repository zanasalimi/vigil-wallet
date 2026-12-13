import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Expo reads `.env` from the app folder only, but this repo keeps one file at its root. The
 * app's own file wins; variables already set in the shell are never overwritten.
 */
export function loadRootEnv(appDir: string): void {
  if (existsSync(join(appDir, '.env'))) return;
  const rootFile = join(appDir, '..', '..', '.env');
  if (!existsSync(rootFile)) return;
  for (const [key, value] of Object.entries(parseEnv(readFileSync(rootFile, 'utf8')))) {
    process.env[key] ??= value;
  }
}

/**
 * Drops the keys that have no value. Expo's manifest turns a null into `{}`, which the app
 * would then read as a malformed setting instead of one that is not set.
 */
export function presentValues(
  values: Readonly<Record<string, string | null>>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values).filter((entry): entry is [string, string] => entry[1] !== null),
  );
}

loadRootEnv(__dirname);

function fromEnvironment(name: string): string | null {
  const value: unknown = process.env[name];
  return typeof value === 'string' && value !== '' ? value : null;
}

// Adds the values that come from the environment. The rest lives in app.json.
export default ({ config }: ConfigContext): ExpoConfig => {
  const extra: Record<string, unknown> = config.extra ?? {};
  const eas: Record<string, unknown> =
    typeof extra['eas'] === 'object' && extra['eas'] !== null ? { ...extra['eas'] } : {};
  const projectId = fromEnvironment('EAS_PROJECT_ID');
  // Android push needs the Firebase file. It stays outside the repo and is named by the build.
  const googleServicesFile = fromEnvironment('GOOGLE_SERVICES_JSON');
  return {
    name: 'Vigil',
    slug: 'vigil',
    ...config,
    ...(config.android === undefined && googleServicesFile === null
      ? {}
      : { android: { ...config.android, ...presentValues({ googleServicesFile }) } }),
    extra: {
      ...extra,
      ...presentValues({
        walletConnectProjectId: fromEnvironment('EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID'),
        walletConnectMetadataUrl: fromEnvironment('EXPO_PUBLIC_WALLETCONNECT_METADATA_URL'),
        backendUrl: fromEnvironment('EXPO_PUBLIC_VIGIL_API_URL'),
        // Development builds only: local forked nodes for end-to-end runs.
        localRpc: fromEnvironment('VIGIL_LOCAL_RPC'),
      }),
      // Left out when unset: the manifest would turn a null into an empty object.
      ...(projectId === null ? {} : { eas: { ...eas, projectId } }),
    },
  };
};
