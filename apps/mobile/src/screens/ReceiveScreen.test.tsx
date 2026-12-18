import type { ComponentProps } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { testAccount, testServices } from '../../test/fakes/services';
import { markPhraseChecked } from '../store/persona';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { ReceiveScreen } from './ReceiveScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const account = { ...testAccount, name: 'Account 1' };

async function show(
  services: WalletServices,
  backedUp = true,
  onBackUp = () => undefined,
  props: Partial<ComponentProps<typeof ReceiveScreen>> = {},
) {
  // The sheet follows the persona's real backup status.
  if (backedUp)
    services.persona.set((data) => ({ ...data, backup: markPhraseChecked(data.backup, 1) }));
  await render(
    <WalletProvider services={services}>
      <ReceiveScreen account={account} onBackUp={onBackUp} onBack={() => undefined} {...props} />
    </WalletProvider>,
  );
}

describe('ReceiveScreen', () => {
  it('remembers the copied address for the paste check', async () => {
    const services = testServices();
    const remember = jest.spyOn(services.clipboard, 'remember');
    await show(services);
    await fireEvent.press(screen.getByText('Copy'));
    expect(remember).toHaveBeenCalledWith(testAccount.address);
  });

  it('shows the code, the address in fours and which network to use', async () => {
    await show(testServices());
    expect(screen.getByTestId('receive-qr')).toBeOnTheScreen();
    expect(screen.getByLabelText('QR code for your address')).toBeOnTheScreen();
    expect(screen.getByText('Works on every network')).toBeOnTheScreen();
    expect(screen.getByText(/Tell the sender to pick Sepolia\./)).toBeOnTheScreen();
    expect(screen.getByTestId('guardian-mark', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('leaves with Close, as the screen opens over the others', async () => {
    await show(testServices());
    expect(screen.getByLabelText('Close')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Back')).toBeNull();
  });

  it('draws no test-mode banner on a test network, as the kit has none', async () => {
    await show(testServices());
    expect(screen.queryByText('Test funds have no real value.')).toBeNull();
  });

  it('shows the network pill when there are two or more networks', async () => {
    await show(testServices());
    expect(screen.getByTestId('receive-network-picker')).toBeOnTheScreen();
    expect(screen.getByLabelText('Network, Sepolia')).toBeOnTheScreen();
  });

  it('picks another network from the menu and names it in the note', async () => {
    const services = testServices();
    await show(services);
    await fireEvent.press(screen.getByTestId('receive-network-picker'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText('Same address on every network')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Base Sepolia' }));
    expect(services.settings.get().activeChainIds.testnet).toBe(84532);
    expect(screen.getByText(/Tell the sender to pick Base Sepolia\./)).toBeOnTheScreen();
  });

  it('hides the network pill with a single network', async () => {
    const services = testServices();
    services.settings.set((value) => ({ ...value, enabledChainIds: [11155111] }));
    await show(services);
    expect(screen.queryByTestId('receive-network-picker')).toBeNull();
  });

  it('centres the address under the centred title', async () => {
    await show(testServices());
    expect(screen.getByTestId('receive-address')).toHaveStyle({ textAlign: 'center' });
  });

  it('copies the address and confirms it', async () => {
    const services = testServices();
    await show(services);
    await fireEvent.press(screen.getByText('Copy'));
    expect(services.copied).toEqual([testAccount.address]);
    expect(screen.getByText('Address copied')).toBeOnTheScreen();
    expect(screen.getByText('Copied')).toBeOnTheScreen();
    expect(screen.getByTestId('guardian-mark', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('shares the plain address', async () => {
    const services = testServices();
    await show(services);
    await fireEvent.press(screen.getByText('Share'));
    expect(services.shared).toEqual([testAccount.address]);
  });

  it('asks for a backup first when there is none, once', async () => {
    const services = testServices();
    const onBackUp = jest.fn();
    await show(services, false, onBackUp);
    expect(screen.getByText('Back up before you receive')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Later'));
    expect(services.persona.get().receiveBackupSheetSeen).toBe(true);
    expect(onBackUp).not.toHaveBeenCalled();
  });

  it('opens the backup flow from the sheet', async () => {
    const onBackUp = jest.fn();
    await show(testServices(), false, onBackUp);
    await fireEvent.press(screen.getByText('Back up now'));
    expect(onBackUp).toHaveBeenCalledTimes(1);
  });

  it('does not show the backup sheet again once dismissed', async () => {
    const services = testServices();
    services.persona.set((data) => ({ ...data, receiveBackupSheetSeen: true }));
    await show(services, false);
    expect(screen.queryByText('Back up before you receive')).toBeNull();
  });

  describe('loading', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('holds the code space with a skeleton until the address is derived', async () => {
      await show(testServices(), true, undefined, { account: null });
      expect(screen.queryByTestId('receive-qr')).toBeNull();
      expect(screen.getByLabelText('Loading')).toBeOnTheScreen();
      expect(screen.queryByText('Getting your address...')).toBeNull();
    });

    it('says what is happening after 2 s and offers Try again after 10 s', async () => {
      const onRetry = jest.fn();
      await show(testServices(), true, undefined, { account: null, onRetry });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(2000);
      });
      expect(screen.getByText('Getting your address...')).toBeOnTheScreen();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(8000);
      });
      await fireEvent.press(screen.getByText('Try again'));
      expect(onRetry).toHaveBeenCalledTimes(1);
    });

    it('offers Try again at once when the address could not be derived', async () => {
      await show(testServices(), true, undefined, { account: null, failed: true });
      expect(screen.getByText('Try again')).toBeOnTheScreen();
    });

    it('does not ask for a backup before there is an address to receive on', async () => {
      await show(testServices(), false, undefined, { account: null });
      expect(screen.queryByText('Back up before you receive')).toBeNull();
    });
  });

  describe('offline', () => {
    it('keeps everything working and draws nothing extra, as the kit does', async () => {
      const services = testServices();
      services.connectivity.set({ offline: true });
      await show(services);
      expect(screen.queryByTestId('receive-offline')).toBeNull();
      expect(screen.queryByText(/offline/i)).toBeNull();
      await fireEvent.press(screen.getByText('Copy'));
      expect(services.copied).toEqual([testAccount.address]);
    });
  });

  it('has no code and no copy for a watched address, and says why', async () => {
    await show(testServices(), true, undefined, { watchOnly: true });
    expect(screen.getByTestId('receive-watch-only')).toBeOnTheScreen();
    expect(screen.queryByTestId('receive-qr')).toBeNull();
    expect(screen.queryByTestId('receive-copy')).toBeNull();
  });

  it('says a vault address holds what is sent to it before it can leave', async () => {
    await show(testServices(), true, undefined, {
      vaultNote: {
        title: "This is your vault's address",
        message: 'Anything sent here waits 24 h to leave.',
      },
    });
    expect(screen.getByTestId('receive-vault-note')).toBeOnTheScreen();
    expect(screen.getByText('Anything sent here waits 24 h to leave.')).toBeOnTheScreen();
    expect(screen.queryByTestId('receive-works-everywhere')).toBeNull();
    expect(screen.getByTestId('receive-qr')).toBeOnTheScreen();
  });
});
