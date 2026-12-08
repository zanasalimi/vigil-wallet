import { render, screen } from '@testing-library/react-native';

import { fakeSigner } from '../../test/fakes/signer';
import { testAccount, testServices } from '../../test/fakes/services';
import { Text } from 'react-native';
import { WalletProvider } from '../wallet/context';
import { AccountGate } from './AccountGate';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

describe('AccountGate', () => {
  it('gives the first account to its child once the signer answers', async () => {
    const services = testServices({ signer: fakeSigner({ kind: 'unavailable' }, [testAccount]) });
    await render(
      <WalletProvider services={services}>
        <AccountGate>{(account) => <Text>{account.name}</Text>}</AccountGate>
      </WalletProvider>,
    );
    expect(await screen.findByText('Account 1')).toBeOnTheScreen();
  });

  it('says so when there is no account', async () => {
    const services = testServices({ signer: fakeSigner({ kind: 'unavailable' }, []) });
    await render(
      <WalletProvider services={services}>
        <AccountGate>{() => <Text>never</Text>}</AccountGate>
      </WalletProvider>,
    );
    expect(await screen.findByText('No account is available in this build yet.')).toBeOnTheScreen();
  });
});
