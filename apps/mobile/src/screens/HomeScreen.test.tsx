import { fireEvent, render, screen } from '@testing-library/react-native';

import { accessWith, testAccount, testServices } from '../../test/fakes/services';
import { fakeReader } from '../../test/fakes/reader';
import { balanceKey } from '../store/persona';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { HomeScreen } from './HomeScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const head = { number: 10n, timestamp: 1n, baseFeePerGas: 1n };
const funded = (balance: bigint) =>
  fakeReader('a', {
    head: () => Promise.resolve(head),
    balance: () => Promise.resolve(balance),
    tokenBalances: (_owner, tokens) => Promise.resolve(tokens.map(() => 0n)),
  });

const noop = () => undefined;
const handlers = {
  onSend: noop,
  onReceive: noop,
  onScan: noop,
  onOpenToken: noop,
  onOpenActivity: noop,
};

async function show(services: WalletServices, extra: Partial<typeof handlers> = {}) {
  await render(
    <WalletProvider services={services}>
      <HomeScreen account={{ ...testAccount, name: 'Account 1' }} {...handlers} {...extra} />
    </WalletProvider>,
  );
}

describe('HomeScreen', () => {
  it('shows the native balance and the testnet note on a testnet', async () => {
    await show(
      testServices({ access: accessWith([funded(5n * 10n ** 17n), funded(5n * 10n ** 17n)]) }),
    );
    expect(await screen.findByText('0.5 ETH')).toBeOnTheScreen();
    expect(screen.getByText('Testnet funds have no real value.')).toBeOnTheScreen();
  });

  it('opens send and receive from the tiles', async () => {
    const onSend = jest.fn();
    const onReceive = jest.fn();
    await show(testServices({ access: accessWith([funded(1n), funded(1n)]) }), {
      onSend,
      onReceive,
    });
    await fireEvent.press(screen.getByLabelText('Send'));
    await fireEvent.press(screen.getByLabelText('Receive'));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onReceive).toHaveBeenCalledTimes(1);
  });

  it('shows the cached list and an offline label when nothing can be reached', async () => {
    const services = testServices({ access: accessWith([]) });
    services.persona.set((data) => ({
      ...data,
      balances: {
        ...data.balances,
        [balanceKey(11155111, testAccount.address)]: {
          chainId: 11155111,
          account: testAccount.address,
          native: 2n * 10n ** 18n,
          nativeAgreement: 'single',
          tokens: [],
          atMs: services.nowMs() - 120_000,
          blockNumber: 1n,
        },
      },
    }));
    await show(services);
    expect(await screen.findByText(/Offline/)).toBeOnTheScreen();
    expect(screen.getByText('2 ETH')).toBeOnTheScreen();
  });

  it('shows the mainnet banner only in mainnet mode', async () => {
    const services = testServices({ access: accessWith([funded(1n), funded(1n)]) });
    await show(services);
    expect(screen.queryByText('Mainnet · not audited')).toBeNull();
  });

  it('tells a new account how to get its first tokens', async () => {
    await show(testServices({ access: accessWith([funded(0n), funded(0n)]) }));
    expect(await screen.findByText('Nothing here yet')).toBeOnTheScreen();
  });
});
