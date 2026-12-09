import { PersonaStorage, type PersonaSection, type Scheduler } from './personaStorage';
import { createWalletKitPort } from './walletKitAdapter';

const coreOptions: unknown[] = [];

jest.mock('@walletconnect/react-native-compat', () => ({}));
jest.mock('@walletconnect/core', () => ({
  Core: function Core(options: unknown) {
    coreOptions.push(options);
  },
}));
jest.mock('@reown/walletkit', () => ({
  WalletKit: { init: () => Promise.reject(new Error('stop after core')) },
}));

const scheduler: Scheduler = { nowMs: () => 0, after: () => () => undefined };
const section: PersonaSection = { read: () => ({}), write: () => Promise.resolve() };

describe('WalletConnect client options', () => {
  it('turns the SDK telemetry off, so nothing is posted to a third party', async () => {
    await expect(
      createWalletKitPort(new PersonaStorage(section, scheduler, () => 1), {
        projectId: '0123456789abcdef0123456789abcdef',
        metadata: { name: 'Vigil', description: 'Wallet', url: 'https://example.org', icons: [] },
      }),
    ).rejects.toThrow('stop after core');
    expect(coreOptions).toHaveLength(1);
    expect(coreOptions[0]).toMatchObject({ telemetryEnabled: false, logger: 'silent' });
  });
});
