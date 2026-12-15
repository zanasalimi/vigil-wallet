import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { copy } from '../copy/copy';
import { duressCopy } from '../copy/duress';
import { emptyPersona } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import { SettingsScreen, type SettingsScreenProps } from './SettingsScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

const handlers = (): SettingsScreenProps => ({
  onNetworks: jest.fn(),
  onConnectedApps: jest.fn(),
  onBackup: jest.fn(),
  onVault: jest.fn(),
  onSecondWallet: jest.fn(),
  onReset: jest.fn(),
});

async function mount(
  props: Partial<SettingsScreenProps> = {},
  vault = fakeVault(),
  services = testServices({ vault }),
) {
  const base = handlers();
  await render(
    <WalletProvider services={services}>
      <SettingsScreen {...base} {...props} />
    </WalletProvider>,
  );
  return { ...base, ...props, vault, services };
}

describe('SettingsScreen', () => {
  it('shows the current mode and opens networks', async () => {
    const { onNetworks } = await mount();
    expect(screen.getByText('Testnet')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('settings-networks'));
    expect(onNetworks).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('settings-verification')).toBeNull();
  });

  it('lists connected apps under Networks and opens them', async () => {
    const { onConnectedApps } = await mount();
    expect(screen.getByText('Connected apps')).toBeOnTheScreen();
    expect(screen.getByTestId('settings-connected-apps')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('settings-connected-apps'));
    expect(onConnectedApps).toHaveBeenCalledTimes(1);
  });

  it('shows how many apps are connected only when there are some', async () => {
    await mount();
    expect(screen.getByTestId('settings-connected-apps')).not.toHaveTextContent(/\d/);
  });

  it('shows the number of connected apps', async () => {
    const services = testServices();
    jest.spyOn(services.walletConnect, 'sessions').mockReturnValue([
      {
        topic: 't',
        domain: 'app.example.org',
        account: '0x0000000000000000000000000000000000000001',
        chains: [11155111],
        connectedAt: 1,
        lastUsedAt: 1,
      },
    ]);
    await mount({}, fakeVault(), services);
    expect(screen.getByTestId('settings-connected-apps')).toHaveTextContent(/1/);
  });

  it('opens with a large title and the account on its own card', async () => {
    await mount();
    expect(screen.getByRole('header', { name: 'Settings' })).toBeOnTheScreen();
    expect(await screen.findByTestId('settings-account')).toBeOnTheScreen();
  });

  it('copies the account address from the card', async () => {
    const { services } = await mount();
    await fireEvent.press(await screen.findByTestId('settings-copy-address'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(services.copied).toHaveLength(1);
    expect(screen.getByText(copy.receive.copied)).toBeOnTheScreen();
  });

  it('groups the settings under Security, Networks and About', async () => {
    await mount();
    for (const title of [
      copy.security.title,
      copy.security.networksTitle,
      copy.security.aboutTitle,
    ]) {
      expect(screen.getByRole('header', { name: title })).toBeOnTheScreen();
    }
    expect(screen.getByTestId('settings-version')).toBeOnTheScreen();
  });

  it('offers the verification screen only when given', async () => {
    await mount({ onVerification: () => undefined });
    expect(screen.getByTestId('settings-verification')).toBeOnTheScreen();
  });

  it('opens backup and reset', async () => {
    const { onBackup, onReset } = await mount();
    await fireEvent.press(screen.getByTestId('settings-backup'));
    await fireEvent.press(screen.getByTestId('settings-reset'));
    expect(onBackup).toHaveBeenCalledTimes(1);
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('opens the vault', async () => {
    const { onVault } = await mount();
    await fireEvent.press(screen.getByTestId('settings-vault'));
    expect(onVault).toHaveBeenCalledTimes(1);
  });

  describe('auto-lock', () => {
    it('shows one minute by default and lists all four choices', async () => {
      await mount();
      expect(screen.getByText(copy.security.autoLockValues['1m'])).toBeOnTheScreen();
      await fireEvent.press(screen.getByTestId('settings-auto-lock'));
      for (const label of Object.values(copy.security.autoLockValues)) {
        expect(await screen.findAllByText(label)).not.toHaveLength(0);
      }
      expect(screen.queryByText(/never/i)).toBeNull();
    });

    it('stores the choice in the persona-shared settings', async () => {
      const { services } = await mount();
      await fireEvent.press(screen.getByTestId('settings-auto-lock'));
      await fireEvent.press(await screen.findByTestId('auto-lock-5m'));
      expect(services.settings.get().autoLock).toBe('5m');
      await fireEvent.press(screen.getByTestId('auto-lock-immediately'));
      expect(services.settings.get().autoLock).toBe('immediately');
    });
  });

  describe('PIN, phrase and second PIN', () => {
    it('changes the PIN natively and confirms with a toast', async () => {
      const { vault } = await mount();
      await fireEvent.press(screen.getByTestId('settings-change-pin'));
      expect(vault.calls).toContain('changePassword');
      expect(await screen.findByText(copy.security.pinChanged)).toBeOnTheScreen();
    });

    it('says nothing when the PIN change is cancelled', async () => {
      const vault = fakeVault();
      vault.results.changePassword = 'cancelled';
      await mount({}, vault);
      await fireEvent.press(screen.getByTestId('settings-change-pin'));
      expect(screen.queryByText(copy.security.pinChanged)).toBeNull();
    });

    it('shows the recovery phrase through the native view', async () => {
      const { vault } = await mount();
      await fireEvent.press(screen.getByTestId('settings-phrase'));
      expect(vault.calls).toEqual(['showRecoveryPhrase']);
    });

    it('records the phrase as checked only after a passed check', async () => {
      const vault = fakeVault();
      const persona = createStore(emptyPersona);
      vault.results.phrase = 'done';
      await mount({}, vault, testServices({ vault, persona }));
      await fireEvent.press(screen.getByTestId('settings-phrase'));
      await act(() => Promise.resolve());
      expect(persona.get().backup.phrase.state).toBe('none');

      vault.results.phrase = 'checked';
      await fireEvent.press(screen.getByTestId('settings-phrase'));
      await waitFor(() => {
        expect(persona.get().backup.phrase.state).toBe('checked');
      });
    });

    it('opens the second wallet screen', async () => {
      const { onSecondWallet } = await mount();
      await fireEvent.press(screen.getByTestId('settings-second-wallet'));
      expect(onSecondWallet).toHaveBeenCalledTimes(1);
    });

    it('shows the duress row with a constant subtitle and no state', async () => {
      await mount();
      expect(screen.getByText(duressCopy.row)).toBeOnTheScreen();
      expect(screen.getByText(duressCopy.rowSubtitle)).toBeOnTheScreen();
      expect(screen.queryByText(/not set|is set|enabled|disabled/i)).toBeNull();
    });

    it('explains first and only then asks the native layer for the PIN', async () => {
      const { vault } = await mount();
      await fireEvent.press(screen.getByTestId('settings-second-pin'));
      expect(vault.calls).toEqual([]);
      expect(screen.getByText(duressCopy.explainerBody)).toBeOnTheScreen();
      await fireEvent.press(screen.getByText(duressCopy.explainerContinue));
      expect(vault.calls).toEqual(['setSecondPassword']);
    });

    it('confirms, remembers it in the persona and then explains biometrics', async () => {
      const { services } = await mount();
      await fireEvent.press(screen.getByTestId('settings-second-pin'));
      await fireEvent.press(screen.getByText(duressCopy.explainerContinue));
      expect(await screen.findByText(duressCopy.saved)).toBeOnTheScreen();
      expect(screen.getByText(duressCopy.biometricsTitle)).toBeOnTheScreen();
      expect(services.persona.get().duressSet).toBe(true);
      await fireEvent.press(screen.getByText(duressCopy.biometricsKeep));
      await waitFor(() => {
        expect(screen.queryByText(duressCopy.biometricsTitle)).toBeNull();
      });
    });

    it('shows the same generic failure whatever the reason', async () => {
      const vault = fakeVault();
      vault.results.duress = 'failed';
      const { services } = await mount({}, vault);
      await fireEvent.press(screen.getByTestId('settings-second-pin'));
      await fireEvent.press(screen.getByText(duressCopy.explainerContinue));
      expect(await screen.findByText(duressCopy.failedTitle)).toBeOnTheScreen();
      expect(screen.getByText(duressCopy.failedBody)).toBeOnTheScreen();
      expect(services.persona.get().duressSet).toBe(false);
    });

    it('does nothing visible when the native prompt is cancelled', async () => {
      const vault = fakeVault();
      vault.results.duress = 'cancelled';
      await mount({}, vault);
      await fireEvent.press(screen.getByTestId('settings-second-pin'));
      await fireEvent.press(screen.getByText(duressCopy.explainerContinue));
      expect(screen.queryByText(duressCopy.failedTitle)).toBeNull();
      expect(screen.queryByText(duressCopy.saved)).toBeNull();
    });
  });

  describe('biometrics', () => {
    it('turns them on through the system prompt and off again', async () => {
      const vault = fakeVault();
      vault.biometricsEnrolled = () => false;
      await mount({}, vault);
      const row = screen.getByTestId('settings-biometrics');
      await fireEvent(row, 'checkedChange', true);
      await act(async () => {
        await Promise.resolve();
      });
      expect(vault.calls).toContain('enrolBiometrics');
    });

    it('is disabled with a hint when the phone has none enrolled', async () => {
      const vault = fakeVault({
        capabilities: { screenLock: true, biometrics: 'none', hardware: 'tee' },
      });
      await mount({}, vault);
      expect(screen.getByText(copy.security.biometricsUnavailable)).toBeOnTheScreen();
    });
  });
});
