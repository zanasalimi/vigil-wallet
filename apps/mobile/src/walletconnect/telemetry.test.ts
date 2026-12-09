import { PersonaStorage, type PersonaSection, type Scheduler } from './personaStorage';
import { generatePlatformLogger } from '@walletconnect/logger';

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
    expect(coreOptions[0]).toMatchObject({ telemetryEnabled: false });
  });

  it('keeps everything the SDK logs out of the console, in every build', async () => {
    await expect(
      createWalletKitPort(new PersonaStorage(section, scheduler, () => 1), {
        projectId: '0123456789abcdef0123456789abcdef',
        metadata: { name: 'Vigil', description: 'Wallet', url: 'https://example.org', icons: [] },
      }),
    ).rejects.toThrow('stop after core');
    const { logger: option } = coreOptions[coreOptions.length - 1] as { logger: string };
    const spies = (['error', 'warn', 'info', 'log', 'debug'] as const).map((method) =>
      jest.spyOn(console, method).mockImplementation(() => undefined),
    );
    // The SDK builds its logger the same way from this option; the relay reports a lost
    // connection at error level, which the development overlay would show over the app.
    const { logger } = generatePlatformLogger({ opts: { level: option }, loggerOverride: option });
    logger.error('No internet connection detected');
    logger.warn('request');
    spies.forEach((spy) => {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });
  });
});
