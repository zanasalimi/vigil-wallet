import { fireEvent, render, screen } from '@testing-library/react-native';

import { testAccount, testServices } from '../../test/fakes/services';
import { tokensCopy } from '../copy/home';
import { WalletProvider } from '../wallet/context';
import { TokensScreen } from './TokensScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

async function show(onOpenToken = jest.fn()) {
  await render(
    <WalletProvider services={testServices()}>
      <TokensScreen
        account={testAccount.address}
        onBack={() => undefined}
        onOpenToken={onOpenToken}
      />
    </WalletProvider>,
  );
  return onOpenToken;
}

describe('TokensScreen', () => {
  it('has a Tokens title, a search button and an All chip that starts selected', async () => {
    await show();
    expect(screen.getByRole('header', { name: tokensCopy.title })).toBeOnTheScreen();
    expect(screen.getByTestId('tokens-search')).toBeOnTheScreen();
    expect(screen.getByTestId('tokens-chip-all')).toBeSelected();
    expect(screen.queryByTestId('tokens-search-field')).toBeNull();
  });

  it('opens and closes the search field from the search button', async () => {
    await show();
    await fireEvent.press(screen.getByTestId('tokens-search'));
    expect(screen.getByTestId('tokens-search-field')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('tokens-search'));
    expect(screen.queryByTestId('tokens-search-field')).toBeNull();
  });

  it('says so when nothing matches the search', async () => {
    await show();
    await fireEvent.press(screen.getByTestId('tokens-search'));
    await fireEvent.changeText(screen.getByTestId('tokens-search-field'), 'zzzzzz');
    expect(screen.getByTestId('tokens-empty')).toHaveTextContent(tokensCopy.noMatch);
  });
});
