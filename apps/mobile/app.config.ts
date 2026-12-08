import type { ConfigContext, ExpoConfig } from 'expo/config';

import { presentValues } from './src/env/presentValues';
import { loadRootEnv } from './src/env/rootEnv';

loadRootEnv(__dirname);

function fromEnvironment(name: string): string | null {
  const value: unknown = process.env[name];
  return typeof value === 'string' && value !== '' ? value : null;
}

// Adds the values that come from the environment. The rest lives in app.json.
export default ({ config }: ConfigContext): ExpoConfig => {
  const extra: Record<string, unknown> = config.extra ?? {};
  return {
    name: 'Vigil',
    slug: 'vigil',
    ...config,
    extra: {
      ...extra,
      ...presentValues({
        walletConnectProjectId: fromEnvironment('EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID'),
        walletConnectMetadataUrl: fromEnvironment('EXPO_PUBLIC_WALLETCONNECT_METADATA_URL'),
        backendUrl: fromEnvironment('EXPO_PUBLIC_VIGIL_API_URL'),
      }),
    },
  };
};
