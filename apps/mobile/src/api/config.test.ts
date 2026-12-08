import { devBackendUrl, readBackendConfig, normalizeOrigin } from './config';

describe('normalizeOrigin', () => {
  it.each([
    ['https://api.vigil.example', 'https://api.vigil.example'],
    ['HTTPS://API.Vigil.Example/', 'https://api.vigil.example'],
    ['https://api.vigil.example:443', 'https://api.vigil.example'],
    ['https://api.vigil.example:8443', 'https://api.vigil.example:8443'],
  ])('accepts %s as %s', (input, expected) => {
    expect(normalizeOrigin(input, false)).toBe(expected);
  });

  it.each([
    'http://api.vigil.example',
    'https://user:pass@api.vigil.example',
    'https://api.vigil.example/v1',
    'https://api.vigil.example?x=1',
    'https://api.vigil.example/#top',
    'https://api.vigil.example:0',
    'https://api.vigil.example:65536',
    'https://exämple.org',
    'https://api.vigil.example:80x',
    'ftp://api.vigil.example',
    'api.vigil.example',
    '',
    `https://${'a'.repeat(250)}.example`,
  ])('refuses %j', (input) => {
    expect(normalizeOrigin(input, false)).toBeNull();
  });

  it('allows plain http only on loopback in development builds', () => {
    expect(normalizeOrigin('http://localhost:8080', true)).toBe('http://localhost:8080');
    expect(normalizeOrigin('http://127.0.0.1:8080', true)).toBe('http://127.0.0.1:8080');
    expect(normalizeOrigin('http://[::1]:8080', true)).toBe('http://[::1]:8080');
    expect(normalizeOrigin('http://localhost:8080', false)).toBeNull();
    expect(normalizeOrigin('http://api.vigil.example', true)).toBeNull();
    expect(normalizeOrigin('http://localhost.evil.example', true)).toBeNull();
  });

  it('drops the default port for http', () => {
    expect(normalizeOrigin('http://localhost:80', true)).toBe('http://localhost');
  });
});

describe('readBackendConfig', () => {
  it('reads the backend and WalletConnect metadata URLs from the Expo config', () => {
    expect(
      readBackendConfig(
        {
          backendUrl: 'https://api.vigil.example',
          walletConnectMetadataUrl: 'https://vigil.example',
        },
        false,
      ),
    ).toEqual({
      origin: 'https://api.vigil.example',
      walletConnectMetadataUrl: 'https://vigil.example',
    });
  });

  it('points development builds at the local API through adb reverse when nothing is set', () => {
    expect(devBackendUrl).toBe('http://localhost:8080');
    expect(readBackendConfig({}, true)?.origin).toBe('http://localhost:8080');
    expect(readBackendConfig(undefined, true)?.origin).toBe('http://localhost:8080');
  });

  it('has no backend in a release build that configures none', () => {
    expect(readBackendConfig({}, false)).toBeNull();
  });

  it('has no backend when the configured URL is not acceptable', () => {
    expect(readBackendConfig({ backendUrl: 'http://api.vigil.example' }, false)).toBeNull();
    expect(readBackendConfig({ backendUrl: 'http://api.vigil.example' }, true)).toBeNull();
    expect(readBackendConfig({ backendUrl: 42 }, true)).toBeNull();
  });

  it('reads the empty object the Expo manifest serves for an unset value as not set', () => {
    expect(readBackendConfig({ backendUrl: {} }, true)?.origin).toBe('http://localhost:8080');
    expect(readBackendConfig({ backendUrl: {} }, false)).toBeNull();
  });

  it('keeps the metadata URL to https and null otherwise', () => {
    const base = { backendUrl: 'https://api.vigil.example' };
    expect(
      readBackendConfig({ ...base, walletConnectMetadataUrl: 'http://vigil.example' }, true),
    ).toMatchObject({ walletConnectMetadataUrl: null });
    expect(readBackendConfig(base, true)).toMatchObject({ walletConnectMetadataUrl: null });
  });
});
