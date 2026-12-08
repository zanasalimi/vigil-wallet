import type { ConfigContext, ExpoConfig } from 'expo/config';

// Adds the one value that comes from the environment. The rest lives in app.json.
export default ({ config }: ConfigContext): ExpoConfig => {
  const extra: Record<string, unknown> = config.extra ?? {};
  const projectId: unknown = process.env['EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID'];
  return {
    name: 'Vigil',
    slug: 'vigil',
    ...config,
    extra: {
      ...extra,
      walletConnectProjectId: typeof projectId === 'string' && projectId !== '' ? projectId : null,
    },
  };
};
