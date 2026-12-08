import { fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
import { SettingsScreen } from './SettingsScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

describe('SettingsScreen', () => {
  it('shows the current mode and opens networks', async () => {
    const onNetworks = jest.fn();
    await render(
      <WalletProvider services={testServices()}>
        <SettingsScreen onNetworks={onNetworks} />
      </WalletProvider>,
    );
    expect(screen.getByText('Testnet')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('settings-networks'));
    expect(onNetworks).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('settings-verification')).toBeNull();
  });

  it('offers the verification screen only when given', async () => {
    await render(
      <WalletProvider services={testServices()}>
        <SettingsScreen onNetworks={() => undefined} onVerification={() => undefined} />
      </WalletProvider>,
    );
    expect(screen.getByTestId('settings-verification')).toBeOnTheScreen();
  });
});
