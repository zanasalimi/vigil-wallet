import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { screenTexts } from '../../test/fakes/screenText';
import { testServices } from '../../test/fakes/services';
import { networksCopy } from '../copy/settings';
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

async function show(services: WalletServices = testServices()) {
  jest.spyOn(services.backend, 'health').mockResolvedValue({ kind: 'ok', latencyMs: 1 });
  await render(
    <WalletProvider services={services}>
      <NetworkSettingsScreen onBack={() => undefined} />
    </WalletProvider>,
  );
  return services;
}

afterEach(() => {
  jest.useRealTimers();
});

describe('NetworkSettingsScreen mode', () => {
  it('puts the mode first, in plain words, starting in test mode', async () => {
    const services = await show();
    expect(screen.getByRole('header', { name: networksCopy.title })).toBeOnTheScreen();
    expect(screen.getByText(networksCopy.body)).toBeOnTheScreen();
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
  it('keeps the per-network rows behind Advanced', async () => {
    await show();
    expect(screen.queryByText('Sepolia')).toBeNull();
    await fireEvent.press(screen.getByTestId('networks-advanced'));
    expect(screen.getByText('Sepolia')).toBeOnTheScreen();
    expect(screen.getAllByText(networksCopy.builtIn).length).toBeGreaterThan(0);
    expect(screen.queryByText(/rpc/i)).toBeNull();
  });

  it('switches a network off and on and keeps at least one on', async () => {
    const services = await show();
    await fireEvent.press(screen.getByTestId('networks-advanced'));
    const on = services.settings.get().enabledChainIds.filter((id) => id >= 0);
    expect(on.length).toBeGreaterThan(1);
    await fireEvent(screen.getByTestId('network-toggle-84532'), 'checkedChange', false);
    expect(services.settings.get().enabledChainIds).not.toContain(84532);
    await fireEvent(screen.getByTestId('network-toggle-84532'), 'checkedChange', true);
    expect(services.settings.get().enabledChainIds).toContain(84532);
    for (const id of [11155420, 421614, 84532, 80002, 11155111]) {
      await fireEvent(screen.getByTestId(`network-toggle-${String(id)}`), 'checkedChange', false);
    }
    expect(screen.getByText(networksCopy.keepOne)).toBeOnTheScreen();
    expect(services.settings.get().enabledChainIds).toContain(11155111);
  });
});

describe('NetworkSettingsScreen server', () => {
  it('says Working when the server answers', async () => {
    await show();
    expect(await screen.findByText(networksCopy.serverWorking)).toBeOnTheScreen();
    expect(screen.getByText(networksCopy.serverRow)).toBeOnTheScreen();
    expect(screen.getByText(networksCopy.serverHint)).toBeOnTheScreen();
    expect(screen.queryByText(networksCopy.limitedTitle)).toBeNull();
  });

  it('says Checking first', async () => {
    const services = testServices();
    jest.spyOn(services.backend, 'health').mockReturnValue(new Promise(() => undefined));
    await render(
      <WalletProvider services={services}>
        <NetworkSettingsScreen onBack={() => undefined} />
      </WalletProvider>,
    );
    expect(screen.getByText(networksCopy.serverChecking)).toBeOnTheScreen();
  });

  it('warns that protection is limited when the server does not answer', async () => {
    const services = testServices();
    jest.spyOn(services.backend, 'health').mockResolvedValue({ kind: 'fail' });
    await render(
      <WalletProvider services={services}>
        <NetworkSettingsScreen onBack={() => undefined} />
      </WalletProvider>,
    );
    expect(await screen.findByText(networksCopy.serverDown)).toBeOnTheScreen();
    expect(screen.getByText(networksCopy.limitedBody)).toBeOnTheScreen();
  });

  it('says Offline and does not warn while the phone has no network', async () => {
    const services = testServices();
    services.connectivity.set({ offline: true });
    await show(services);
    expect(screen.getByText(networksCopy.serverOffline)).toBeOnTheScreen();
    expect(screen.queryByText(networksCopy.limitedTitle)).toBeNull();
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

describe('NetworkSettingsScreen own node address', () => {
  async function openSheet(services = testServices()) {
    await show(services);
    await fireEvent.press(screen.getByTestId('networks-advanced'));
    await fireEvent.press(screen.getByTestId('network-address-11155111'));
    return services;
  }

  it('shows the built-in address until one is set', async () => {
    await show();
    await fireEvent.press(screen.getByTestId('networks-advanced'));
    expect(screen.getByTestId('network-address-11155111')).toHaveTextContent(
      networksCopy.rpc.builtIn,
      { exact: false },
    );
  });

  it('keeps a checked address in this wallet only and shows its host', async () => {
    const services = await openSheet();
    await fireEvent.changeText(
      screen.getByLabelText(networksCopy.rpc.label),
      'https://mine.example.org/v1/secret',
    );
    await fireEvent.press(screen.getByTestId('rpc-save'));
    await waitFor(() => {
      expect(services.persona.get().rpcUrls['11155111']).toBe('https://mine.example.org/v1/secret');
    });
    expect(services.settings.get()).not.toHaveProperty('rpcUrls');
    expect(screen.getByTestId('network-address-11155111')).toHaveTextContent('mine.example.org', {
      exact: false,
    });
    expect(screen.queryByText(/secret/)).toBeNull();
  });

  it('does not keep an address that belongs to another network', async () => {
    const services = testServices();
    services.access.probeChainId = () => Promise.resolve(1);
    await openSheet(services);
    await fireEvent.changeText(
      screen.getByLabelText(networksCopy.rpc.label),
      'https://mine.example.org',
    );
    await fireEvent.press(screen.getByTestId('rpc-save'));
    expect(await screen.findByText(networksCopy.rpc.errors.mismatch)).toBeOnTheScreen();
    expect(services.persona.get().rpcUrls).toEqual({});
  });

  it('goes back to the default address', async () => {
    const services = testServices();
    services.persona.set((data) => ({
      ...data,
      rpcUrls: { '11155111': 'https://mine.example.org' },
    }));
    await openSheet(services);
    await fireEvent.press(screen.getByTestId('rpc-reset'));
    expect(services.persona.get().rpcUrls).toEqual({});
  });
});
