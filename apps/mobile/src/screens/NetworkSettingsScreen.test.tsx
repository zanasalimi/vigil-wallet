import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { screenTexts } from '../../test/fakes/screenText';
import { testServices } from '../../test/fakes/services';
import { theme } from '../theme';
import { networksCopy, settingsCopy } from '../copy/settings';
import { createProtectionSource, setProtectionSource } from '../protection/source';
import { emptyPersona, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { NetworkSettingsScreen } from './NetworkSettingsScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

async function show(
  services: WalletServices = testServices(),
  onOpenNetwork: (chainId: number) => void = () => undefined,
) {
  jest.spyOn(services.backend, 'health').mockResolvedValue({ kind: 'ok', latencyMs: 1 });
  await render(
    <WalletProvider services={services}>
      <NetworkSettingsScreen onBack={() => undefined} onOpenNetwork={onOpenNetwork} />
    </WalletProvider>,
  );
  return services;
}

afterEach(() => {
  setProtectionSource(createProtectionSource());
  jest.useRealTimers();
});

describe('NetworkSettingsScreen mode', () => {
  it('puts the mode first, in plain words, starting in test mode', async () => {
    const services = await show();
    expect(screen.getByRole('header', { name: networksCopy.title })).toBeOnTheScreen();
    expect(screen.getByText(networksCopy.real)).toBeOnTheScreen();
    expect(screen.getByText(networksCopy.test)).toBeOnTheScreen();
    expect(screen.getByText(networksCopy.testNote)).toBeOnTheScreen();
    expect(services.settings.get().mode).toBe('testnet');
  });

  it('asks before switching to real money and changes nothing on Cancel', async () => {
    const services = await show();
    await fireEvent.press(screen.getByText(networksCopy.real));
    expect(screen.getByText(networksCopy.switchTitle)).toBeOnTheScreen();
    expect(screen.getByText(networksCopy.switchBody)).toBeOnTheScreen();
    expect(services.settings.get().mode).toBe('testnet');
    await fireEvent.press(screen.getByText(networksCopy.switchCancel));
    expect(services.settings.get().mode).toBe('testnet');
    await waitFor(() => {
      expect(screen.queryByText(networksCopy.switchTitle)).toBeNull();
    });
  });

  it('switches to real money once confirmed and back in one step', async () => {
    const services = await show();
    await fireEvent.press(screen.getByText(networksCopy.real));
    await fireEvent.press(screen.getByText(networksCopy.switchConfirm));
    expect(services.settings.get().mode).toBe('mainnet');
    expect(screen.getByText(networksCopy.realNote)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(networksCopy.test));
    expect(services.settings.get().mode).toBe('testnet');
    expect(screen.getByText(networksCopy.backOnTest)).toBeOnTheScreen();
  });
});

describe('NetworkSettingsScreen networks', () => {
  it('lists every test network with a Test badge, the way the kit does', async () => {
    await show();
    expect(screen.getByText('Sepolia')).toBeOnTheScreen();
    expect(screen.getByText('Base Sepolia')).toBeOnTheScreen();
    expect(screen.getAllByText(networksCopy.testBadge).length).toBe(5);
    expect(screen.getAllByText(networksCopy.builtIn).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('networks-advanced')).toBeNull();
  });

  it('says a hidden network is hidden from Home and a custom one is your RPC', async () => {
    const services = testServices();
    services.settings.set((value) => ({
      ...value,
      enabledChainIds: value.enabledChainIds.filter((id) => id !== 80002),
    }));
    services.persona.set((data) => ({
      ...data,
      rpcUrls: { '11155111': 'https://mine.example.org/v1/secret' },
    }));
    await show(services);
    expect(screen.getByText(networksCopy.hiddenFromHome)).toBeOnTheScreen();
    expect(screen.getByText(networksCopy.ownRpc('mine.example.org'))).toBeOnTheScreen();
    expect(screen.queryByText(/secret/)).toBeNull();
  });

  it('opens the network page for the row that was pressed', async () => {
    const onOpenNetwork = jest.fn();
    await show(testServices(), onOpenNetwork);
    await fireEvent.press(screen.getByTestId('network-row-84532'));
    expect(onOpenNetwork).toHaveBeenCalledWith(84532);
  });
});

describe('NetworkSettingsScreen server', () => {
  it('says Working when the server answers', async () => {
    await show();
    expect(await screen.findByText(networksCopy.serverWorking)).toBeOnTheScreen();
    expect(screen.getByText(networksCopy.serverWorking)).toHaveStyle({
      color: theme.color.status.safe,
    });
    expect(screen.getByText(networksCopy.serverRow)).toBeOnTheScreen();
    expect(screen.getByText(networksCopy.serverHint)).toBeOnTheScreen();
    expect(screen.queryByText(networksCopy.limitedTitle)).toBeNull();
  });

  it('says Checking first', async () => {
    const services = testServices();
    jest.spyOn(services.backend, 'health').mockReturnValue(new Promise(() => undefined));
    await render(
      <WalletProvider services={services}>
        <NetworkSettingsScreen onBack={() => undefined} onOpenNetwork={() => undefined} />
      </WalletProvider>,
    );
    expect(screen.getByText(networksCopy.serverChecking)).toBeOnTheScreen();
  });

  it('warns that protection is limited when the server does not answer', async () => {
    const services = testServices();
    jest.spyOn(services.backend, 'health').mockResolvedValue({ kind: 'fail' });
    await render(
      <WalletProvider services={services}>
        <NetworkSettingsScreen onBack={() => undefined} onOpenNetwork={() => undefined} />
      </WalletProvider>,
    );
    expect(await screen.findByText(networksCopy.serverDown)).toBeOnTheScreen();
    expect(screen.getByText(networksCopy.limitedBody)).toBeOnTheScreen();
  });

  it('reads Limited in amber with the banner while the server answers but cannot simulate', async () => {
    const services = testServices();
    setProtectionSource(
      createProtectionSource({
        level: 'limited',
        reasons: [{ reason: 'simulation_unavailable', chainId: null }],
        notices: [],
        checkedAtMs: 1,
      }),
    );
    await show(services);
    const row = screen.getByTestId('networks-server');
    expect(row).toHaveTextContent(networksCopy.serverLimited, { exact: false });
    expect(row).not.toHaveTextContent(networksCopy.serverWorking, { exact: false });
    expect(screen.getByText(networksCopy.serverLimited)).toHaveStyle({
      color: theme.color.status.warning,
    });
    expect(screen.getByText(networksCopy.limitedTitle)).toBeOnTheScreen();
    expect(screen.getByText(networksCopy.limitedChecksBody)).toBeOnTheScreen();
    expect(screen.queryByText(networksCopy.limitedBody)).toBeNull();
  });

  it('reads the same words as Settings for the same server state', async () => {
    const services = testServices();
    setProtectionSource(
      createProtectionSource({
        level: 'limited',
        reasons: [{ reason: 'backend_unverified', chainId: null }],
        notices: [],
        checkedAtMs: 1,
      }),
    );
    await show(services);
    expect(networksCopy.serverLimited).toBe(settingsCopy.backendStatus.limited);
    expect(screen.getByTestId('networks-server')).toHaveTextContent(
      settingsCopy.backendStatus.limited,
      { exact: false },
    );
  });

  it('draws a server that does not answer in amber too', async () => {
    const services = testServices();
    jest.spyOn(services.backend, 'health').mockResolvedValue({ kind: 'fail' });
    await render(
      <WalletProvider services={services}>
        <NetworkSettingsScreen onBack={() => undefined} onOpenNetwork={() => undefined} />
      </WalletProvider>,
    );
    expect(await screen.findByText(networksCopy.serverDown)).toHaveStyle({
      color: theme.color.status.warning,
    });
  });

  it('says Offline and does not warn while the phone has no network', async () => {
    const services = testServices();
    services.connectivity.set({ offline: true });
    await show(services);
    expect(screen.getByText(networksCopy.serverOffline)).toBeOnTheScreen();
    expect(screen.queryByText(networksCopy.limitedTitle)).toBeNull();
  });
});

describe('NetworkSettingsScreen signed response checks', () => {
  it('offers the developer check only when the build passes it in', async () => {
    const onVerification = jest.fn();
    const services = testServices();
    jest.spyOn(services.backend, 'health').mockResolvedValue({ kind: 'ok', latencyMs: 1 });
    await render(
      <WalletProvider services={services}>
        <NetworkSettingsScreen
          onBack={() => undefined}
          onOpenNetwork={() => undefined}
          onVerification={onVerification}
        />
      </WalletProvider>,
    );
    await fireEvent.press(screen.getByText(networksCopy.signedChecks));
    expect(onVerification).toHaveBeenCalledTimes(1);
  });

  it('shows no such row in a release build', async () => {
    await show();
    expect(screen.queryByText(networksCopy.signedChecks)).toBeNull();
  });
});

describe('NetworkSettingsScreen in both wallets', () => {
  it('reads the same whichever wallet is open', async () => {
    await show(testServices({ persona: createStore(emptyPersona) }));
    await screen.findByText(networksCopy.serverWorking);
    const first = screenTexts();
    await act(async () => {
      await screen.unmount();
    });
    await show(
      testServices({ persona: createStore<PersonaData>({ ...emptyPersona, duressSet: true }) }),
    );
    await screen.findByText(networksCopy.serverWorking);
    expect(screenTexts()).toEqual(first);
  });
});
