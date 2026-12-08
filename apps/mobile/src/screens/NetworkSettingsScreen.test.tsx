import { fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { NetworkSettingsScreen } from './NetworkSettingsScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

async function show(services: WalletServices) {
  await render(
    <WalletProvider services={services}>
      <NetworkSettingsScreen onBack={() => undefined} />
    </WalletProvider>,
  );
}

describe('NetworkSettingsScreen', () => {
  it('starts on testnets with the testnet networks listed', async () => {
    const services = testServices();
    await show(services);
    expect(screen.getByText('Sepolia')).toBeOnTheScreen();
    expect(services.settings.get().mode).toBe('testnet');
  });

  it('asks for confirmation before turning mainnet on', async () => {
    const services = testServices();
    await show(services);
    await fireEvent.press(screen.getByTestId('settings-mainnet-switch'));
    expect(screen.getByText('Use real money?')).toBeOnTheScreen();
    expect(services.settings.get().mode).toBe('testnet');
  });

  it('keeps the confirm button off until the checkbox is ticked', async () => {
    const services = testServices();
    await show(services);
    await fireEvent.press(screen.getByTestId('settings-mainnet-switch'));
    await fireEvent.press(screen.getByText('Turn on mainnet'));
    expect(services.settings.get().mode).toBe('testnet');
    await fireEvent.press(screen.getByLabelText('I understand'));
    await fireEvent.press(screen.getByText('Turn on mainnet'));
    expect(services.settings.get().mode).toBe('mainnet');
  });

  it('goes back to testnets without a prompt', async () => {
    const services = testServices();
    services.settings.set((value) => ({ ...value, mode: 'mainnet' }));
    await show(services);
    await fireEvent.press(screen.getByTestId('settings-mainnet-switch'));
    expect(services.settings.get().mode).toBe('testnet');
    expect(screen.getByText('Back on testnets')).toBeOnTheScreen();
  });

  it('refuses to turn the last network off and says why', async () => {
    const services = testServices();
    services.settings.set((value) => ({
      ...value,
      enabledChainIds: [11155111],
    }));
    await show(services);
    await fireEvent.press(screen.getByTestId('network-toggle-11155111'));
    expect(services.settings.get().enabledChainIds).toContain(11155111);
    expect(screen.getByText('Keep at least one network on.')).toBeOnTheScreen();
  });
});
