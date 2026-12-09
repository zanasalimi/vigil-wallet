import { PersonaStorage, type PersonaSection, type Scheduler } from './personaStorage';
import { createWalletKitPort } from './walletKitAdapter';

jest.mock('@walletconnect/react-native-compat', () => ({}));

const scheduler: Scheduler = { nowMs: () => 0, after: () => () => undefined };
const section: PersonaSection = { read: () => ({}), write: () => Promise.resolve() };

describe('what the WalletConnect client writes to the console', () => {
  it('is nothing, not even the errors its stores and engine report', async () => {
    const methods = ['error', 'warn', 'info', 'log', 'debug'] as const;
    const spies = methods.map((method) =>
      jest.spyOn(console, method).mockImplementation(() => undefined),
    );
    const port = await createWalletKitPort(new PersonaStorage(section, scheduler, () => 1), {
      projectId: '0123456789abcdef0123456789abcdef',
      metadata: { name: 'Vigil', description: 'Wallet', url: 'https://example.org', icons: [] },
    });
    // The client reports a reply to a session it does not have at error level, which in a
    // development build would put an overlay over the tab bar.
    await port.respond('unknown-topic', 1, { result: null }).catch(() => undefined);
    await port.destroy();
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });
});
