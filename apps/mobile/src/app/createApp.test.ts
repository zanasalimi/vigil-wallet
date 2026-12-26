import * as signerModule from '../../modules/signer';
import { mainWallets } from '../../test/fakes/wallets';
import { createShell } from '../shell/controller';
import { createApp } from './createApp';

jest.mock('../../modules/signer', () => ({ wallets: jest.fn() }));
jest.mock('@vigil/core-ffi', () => ({}));
jest.mock('../shell/controller', () => ({ createShell: jest.fn() }));
jest.mock('../walletconnect/gateway', () => ({ createWalletConnectGateway: jest.fn() }));
jest.mock('./createServices', () => ({
  createBaseServices: () => ({ access: {}, backend: {} }),
}));
jest.mock('../walletconnect/runtime', () => ({
  createWalletConnectRuntime: () => ({
    start: () => Promise.resolve(),
    stop: () => Promise.resolve(),
  }),
}));

const wallets = jest.mocked(signerModule.wallets);
const shell = jest.mocked(createShell);

interface WalletConnectHooks {
  start: (session: never) => Promise<void>;
  stop: () => Promise<void>;
}

function hooks(): WalletConnectHooks {
  const config = shell.mock.calls[0]?.[0];
  if (config?.walletConnect === undefined) throw new Error('walletConnect not wired');
  return config.walletConnect as unknown as WalletConnectHooks;
}

describe('the lock notice across personas', () => {
  const real = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
  const decoy = '0x52908400098527886E0F7030069857D2E4169EE7';

  beforeEach(() => {
    shell.mockReset();
    wallets.mockReset();
  });

  it('is shown only to the persona whose first address it was raised for', async () => {
    const app = createApp();
    const wallet = hooks();

    wallets.mockResolvedValue(mainWallets(real));
    await wallet.start(undefined as never);
    app.dappPrompts.ui.declinedOnLock(['app.example.org']);
    await wallet.stop();

    wallets.mockResolvedValue(mainWallets(decoy));
    await wallet.start(undefined as never);
    expect(app.dappPrompts.toast()).toBeNull();
    await wallet.stop();

    wallets.mockResolvedValue(mainWallets(real));
    await wallet.start(undefined as never);
    expect(app.dappPrompts.toast()).toBeNull();
  });

  it('is held until the unlocking persona is the one it was raised for', async () => {
    const app = createApp();
    const wallet = hooks();

    wallets.mockResolvedValue(mainWallets(real));
    await wallet.start(undefined as never);
    app.dappPrompts.ui.declinedOnLock(['app.example.org']);
    await wallet.stop();
    wallets.mockResolvedValue(mainWallets(real));
    await wallet.start(undefined as never);
    expect(app.dappPrompts.toast()).toBe(
      'A request from app.example.org was declined because the app locked.',
    );
  });
});
