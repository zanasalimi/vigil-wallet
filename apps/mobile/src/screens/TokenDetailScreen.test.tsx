import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { tokenCopy } from '../copy/home';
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
const words = tokenCopy.detail;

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
  change: null,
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
  change: null,
};

const unlisted: HomeRow = {
  ...row,
  token: other,
  key: `11155111:${other}`,
  listed: false,
  symbol: 'XYZ',
  name: 'Xyz',
  displayName: 'Xyz',
};

const chartAnswer: HistoryResult = {
  ok: true,
  history: {
    asOfMs: 1,
    points: [
      { atMs: 1, usdE18: 4000n * e18 },
      { atMs: 2, usdE18: 4500n * e18 },
    ],
  },
};

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });

interface Handlers {
  onSend: () => void;
  onReceive: () => void;
  onBack: () => void;
  onHome: () => void;
}

async function show(
  wallet: WalletServices,
  shown: HomeRow | undefined,
  extra: Partial<Handlers> = {},
) {
  await render(
    <WalletProvider services={wallet}>
      <TokenDetailScreen
        row={shown}
        onBack={() => undefined}
        onSend={() => undefined}
        onReceive={() => undefined}
        onHome={() => undefined}
        {...extra}
      />
    </WalletProvider>,
  );
  await settle();
}

function mainnet(history: jest.Mock) {
  const wallet = testServices({ priceClient: { list: jest.fn(), history } });
  wallet.settings.set((value) => ({ ...value, mode: 'mainnet' }));
  return wallet;
}

describe('TokenDetailScreen price', () => {
  it('says there is no price on a test network and does not ask the server', async () => {
    const history = jest.fn();
    const wallet = testServices({ priceClient: { list: jest.fn(), history } });
    await show(wallet, row);
    expect(screen.getByText(words.noPrice)).toBeOnTheScreen();
    expect(history).not.toHaveBeenCalled();
    expect(screen.getByText('1.5 ETH')).toBeOnTheScreen();
  });

  it('draws the chart on mainnet and reloads when the range changes', async () => {
    const history = jest.fn().mockResolvedValue(chartAnswer);
    await show(mainnet(history), mainnetRow);
    expect(screen.getByTestId('price-chart')).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('1W'));
    await settle();
    expect(history).toHaveBeenLastCalledWith({ chainId: 1, token: null, range: 'week' });
  });

  it('shows price and chart skeletons while loading', async () => {
    const history = jest.fn().mockReturnValue(new Promise(() => undefined));
    await show(mainnet(history), mainnetRow);
    expect(screen.getAllByLabelText('Loading')).toHaveLength(2);
  });

  it('says there is no history when the server has none for the token', async () => {
    const history = jest.fn().mockResolvedValue({
      ok: true,
      history: { asOfMs: 1, points: [] },
    } satisfies HistoryResult);
    await show(mainnet(history), mainnetRow);
    expect(screen.getByText(words.noHistory)).toBeOnTheScreen();
  });

  it('says the price could not load and tries again', async () => {
    const history = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, reason: 'unavailable' })
      .mockResolvedValue(chartAnswer);
    await show(mainnet(history), mainnetRow);
    expect(screen.getByText(words.priceError)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(words.tryAgain));
    await settle();
    expect(history).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('price-chart')).toBeOnTheScreen();
  });

  it('shows the cached price with its age and does not ask the server when offline', async () => {
    const history = jest.fn();
    const wallet = mainnet(history);
    wallet.prices.set({
      asOfMs: wallet.nowMs() - 12 * 60_000,
      entries: [{ chainId: 1, token: null, usdE18: 3000n * e18, usd24hAgoE18: null }],
    });
    wallet.connectivity.set({ offline: true });
    await show(wallet, mainnetRow);
    expect(history).not.toHaveBeenCalled();
    expect(screen.getByText('$3,000.00')).toBeOnTheScreen();
    expect(screen.getByText(words.priceAge('12 min ago'))).toBeOnTheScreen();
    expect(screen.getByText(words.offlineSend)).toBeOnTheScreen();
  });
});

describe('TokenDetailScreen actions', () => {
  it('pins Send and Receive and calls them', async () => {
    const onSend = jest.fn();
    const onReceive = jest.fn();
    await show(testServices(), row, { onSend, onReceive });
    await fireEvent.press(screen.getByLabelText(words.send));
    await fireEvent.press(screen.getByLabelText(words.receive));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onReceive).toHaveBeenCalledTimes(1);
  });

  it('disables Send at zero balance and says why', async () => {
    const onSend = jest.fn();
    await show(testServices(), { ...row, balance: 0n, amount: '0' }, { onSend });
    expect(screen.getAllByText(words.noBalance('ETH')).length).toBeGreaterThan(0);
    await fireEvent.press(screen.getByLabelText(words.send));
    expect(onSend).not.toHaveBeenCalled();
  });
});

describe('TokenDetailScreen details', () => {
  it('keeps the contract behind a collapsed Details row', async () => {
    await show(testServices(), { ...unlisted, token: usdc, listed: true, symbol: 'USDC' });
    expect(screen.queryByText(usdc)).toBeNull();
    await fireEvent.press(screen.getByText(words.details));
    expect(screen.getByText(words.network)).toBeOnTheScreen();
    expect(screen.getAllByText('Sepolia')).toHaveLength(2);
    expect(screen.getByText(usdc)).toBeOnTheScreen();
  });

  it('copies the contract address', async () => {
    const wallet = testServices();
    await show(wallet, { ...unlisted, token: usdc, listed: true, symbol: 'USDC' });
    await fireEvent.press(screen.getByText(words.details));
    await fireEvent.press(screen.getByTestId('copy-contract'));
    expect(wallet.copied).toEqual([usdc]);
  });
});

describe('TokenDetailScreen unlisted and hidden', () => {
  it('warns about an unlisted token above everything else', async () => {
    await show(testServices(), unlisted);
    expect(screen.getByText(words.unlistedTitle)).toBeOnTheScreen();
    expect(screen.getByText(words.unlistedBody)).toBeOnTheScreen();
  });

  it('does not warn about a listed token', async () => {
    await show(testServices(), row);
    expect(screen.queryByText(words.unlistedTitle)).toBeNull();
  });

  it('hides again through a confirmation', async () => {
    const wallet = testServices();
    await show(wallet, unlisted);
    await fireEvent.press(screen.getByText(words.hideAgain));
    expect(await screen.findByText(tokenCopy.visibility.hideTitle)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(tokenCopy.visibility.hideAction));
    expect(wallet.persona.get().tokenChoices[`11155111:${other}`]).toBe('hidden');
  });

  it('says a hidden token is hidden and shows it through a confirmation when unlisted', async () => {
    const wallet = testServices();
    wallet.persona.set((data) => ({
      ...data,
      tokenChoices: { [`11155111:${other}`]: 'hidden' },
    }));
    await show(wallet, unlisted);
    expect(screen.getByText(words.hiddenLine)).toBeOnTheScreen();
    expect(screen.queryByText(words.hideAgain)).toBeNull();
    await fireEvent.press(screen.getByText(words.showOnHome));
    expect(await screen.findByText(tokenCopy.visibility.showTitle)).toBeOnTheScreen();
    // The screen's own button carries the same words, so the sheet's is the last one.
    const [, confirm] = screen.getAllByText(tokenCopy.visibility.showAction);
    if (confirm === undefined) throw new Error('The sheet action is missing');
    await fireEvent.press(confirm);
    expect(wallet.persona.get().tokenChoices[`11155111:${other}`]).toBe('shown');
  });

  it('offers no hide control for the native coin', async () => {
    await show(testServices(), row);
    expect(screen.queryByText(words.hideAgain)).toBeNull();
  });
});

describe('TokenDetailScreen missing token', () => {
  it('shows skeletons, not the missing screen, while the list is still loading', async () => {
    await render(
      <WalletProvider services={testServices()}>
        <TokenDetailScreen
          row={undefined}
          loading
          onBack={() => undefined}
          onSend={() => undefined}
          onReceive={() => undefined}
          onHome={() => undefined}
        />
      </WalletProvider>,
    );
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();
    expect(screen.queryByText(words.missingTitle)).toBeNull();
  });

  it('never shows a blank screen and goes back to Home', async () => {
    const onHome = jest.fn();
    await show(testServices(), undefined, { onHome });
    expect(screen.getByText(words.missingTitle)).toBeOnTheScreen();
    expect(screen.getByText(words.missingBody)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(words.backToHome));
    expect(onHome).toHaveBeenCalledTimes(1);
  });
});
