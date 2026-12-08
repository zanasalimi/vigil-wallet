import type { ConfigContext } from 'expo/config';

import makeConfig from '../../app.config';

const context: ConfigContext = {
  projectRoot: '.',
  staticConfigPath: null,
  packageJsonPath: null,
  config: { name: 'Vigil', slug: 'vigil', extra: { keep: 1 } },
};

describe('app.config', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('passes the backend and WalletConnect metadata URLs through from the environment', () => {
    process.env['EXPO_PUBLIC_VIGIL_API_URL'] = 'https://api.vigil.example';
    process.env['EXPO_PUBLIC_WALLETCONNECT_METADATA_URL'] = 'https://vigil.example';
    expect(makeConfig(context).extra).toMatchObject({
      keep: 1,
      backendUrl: 'https://api.vigil.example',
      walletConnectMetadataUrl: 'https://vigil.example',
    });
  });

  it('leaves them out when the environment sets none', () => {
    delete process.env['EXPO_PUBLIC_VIGIL_API_URL'];
    delete process.env['EXPO_PUBLIC_WALLETCONNECT_METADATA_URL'];
    const extra = makeConfig(context).extra ?? {};
    expect(extra).not.toHaveProperty('backendUrl');
    expect(extra).not.toHaveProperty('walletConnectMetadataUrl');
  });
});
