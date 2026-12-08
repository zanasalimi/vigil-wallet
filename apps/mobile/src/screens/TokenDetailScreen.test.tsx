import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { testAccount, testServices } from '../../test/fakes/services';
import type { HomeRow } from '../home/model';
import type { HistoryResult } from '../prices/prices';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { TokenDetailScreen } from './TokenDetailScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const e18 = 10n ** 18n;
const other = '0x3333333333333333333333333333333333333333';
const usdc = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';

const row: HomeRow = {
  key: '11155111:native',
  chainId: 11155111,
  chainName: 'Sepolia',
  token: null,
  symbol: 'ETH',
  name: 'Ether',
  displayName: 'Ether',
  decimals: 18,
  balance: 15n * 10n ** 17n,
  amount: '1.5',
  fiat: null,
  fiatE18: null,
  listed: true,
  hiddenReason: null,
  lookalikeOf: null,
  rawName: 'Ether',
};

const mainnetRow: HomeRow = {
  ...row,
  key: '1:native',
  chainId: 1,
  chainName: 'Ethereum',
  fiat: '$4,500.00',
  fiatE18: 4500n * e18,
};

async function show(wallet: WalletServices, shown: HomeRow, extra = {}) {
  await render(
    <WalletProvider services={wallet}>
      <TokenDetailScreen
        account={{ ...testAccount, name: 'Account 1' }}
        row={shown}
        onBack={() => undefined}
        onSend={() => undefined}
        onReceive={() => undefined}
        {...extra}
      />
    </WalletProvider>,
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

describe('TokenDetailScreen', () => {
  it('says there is no price on a testnet and does not ask the server', async () => {
    const history = jest.fn();
    const wallet = testServices({ priceClient: { list: jest.fn(), history } });
    await show(wallet, row);
    expect(screen.getByText('No price on testnets')).toBeOnTheScreen();
    expect(history).not.toHaveBeenCalled();
    expect(screen.getByText('1.5 ETH')).toBeOnTheScreen();
  });

  it('draws the chart on mainnet and reloads when the range changes', async () => {
    const answer: HistoryResult = {
      ok: true,
      history: {
        asOfMs: 1,
        points: [
          { atMs: 1, usdE18: 4000n * e18 },
          { atMs: 2, usdE18: 4500n * e18 },
        ],
      },
    };
    const history = jest.fn().mockResolvedValue(answer);
    const wallet = testServices({ priceClient: { list: jest.fn(), history } });
    wallet.settings.set((value) => ({ ...value, mode: 'mainnet' }));
    await show(wallet, mainnetRow);
    expect(screen.getByTestId('price-chart')).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('1W'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(history).toHaveBeenLastCalledWith({ chainId: 1, token: null, range: 'week' });
  });

  it('shows an empty state when the server has no history for the token', async () => {
    const history = jest.fn().mockResolvedValue({ ok: false, reason: 'unavailable' });
    const wallet = testServices({ priceClient: { list: jest.fn(), history } });
    wallet.settings.set((value) => ({ ...value, mode: 'mainnet' }));
    await show(wallet, mainnetRow);
    expect(screen.getByText('No price history for this token')).toBeOnTheScreen();
  });

  it('shows where an unlisted token comes from and lets the user show or hide it', async () => {
    const wallet = testServices();
    const unlisted: HomeRow = {
      ...row,
      token: other,
      key: `11155111:${other}`,
      listed: false,
      symbol: 'XYZ',
    };
    await show(wallet, unlisted);
    expect(screen.getByText('Not on a token list')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Hide token'));
    expect(wallet.persona.get().tokenChoices[`11155111:${other}`]).toBe('hidden');
  });

  it('copies the contract address', async () => {
    const wallet = testServices();
    await show(wallet, { ...row, token: usdc, key: 'x', listed: true, symbol: 'USDC' });
    await fireEvent.press(screen.getByTestId('copy-contract'));
    expect(wallet.copied).toEqual([usdc]);
  });
});
