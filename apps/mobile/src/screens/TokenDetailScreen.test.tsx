import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { tokenCopy } from '../copy/home';
import { tokenDetailCopy as kit } from '../copy/tokenDetail';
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
  onApprovals: () => void;
  onHistory: () => void;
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
        onApprovals={() => undefined}
        onHistory={() => undefined}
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

  it('shows a dash, not a guess, for the stats the price source does not give', async () => {
    const history = jest.fn().mockResolvedValue(chartAnswer);
    await show(mainnet(history), mainnetRow);
    for (const label of ['Market cap', '24h volume', 'Circulating', 'All-time high']) {
      expect(screen.getByLabelText(`${label}, —`)).toBeOnTheScreen();
    }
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
    expect(screen.getByText(kit.offline.bannerTitle)).toBeOnTheScreen();
    expect(screen.getByText(kit.offline.bannerBody('12 min ago'))).toBeOnTheScreen();
    expect(screen.getByText(kit.offline.price('$4,500.00', '12 min ago'))).toBeOnTheScreen();
  });
});

describe('TokenDetailScreen full page', () => {
  it('draws the price, the move, the range control, the balance and the four tiles', async () => {
    const history = jest.fn().mockResolvedValue(chartAnswer);
    const onSend = jest.fn();
    const onReceive = jest.fn();
    const onApprovals = jest.fn();
    const onHistory = jest.fn();
    await show(mainnet(history), mainnetRow, { onSend, onReceive, onApprovals, onHistory });
    expect(screen.getByRole('header', { name: '$4,500.00' })).toBeOnTheScreen();
    expect(screen.getByLabelText(/^Up \$500\.00 \(12\.50%\) today/)).toBeOnTheScreen();
    expect(screen.getByLabelText(words.priceRange)).toBeOnTheScreen();
    expect(screen.getByText(kit.yourBalance)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('tile-send'));
    await fireEvent.press(screen.getByTestId('tile-receive'));
    await fireEvent.press(screen.getByTestId('tile-approvals'));
    await fireEvent.press(screen.getByTestId('tile-history'));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onReceive).toHaveBeenCalledTimes(1);
    expect(onApprovals).toHaveBeenCalledTimes(1);
    expect(onHistory).toHaveBeenCalledTimes(1);
  });

  it('shows the high and the low of the range from the real points, named by the range', async () => {
    await show(mainnet(jest.fn().mockResolvedValue(chartAnswer)), mainnetRow);
    expect(screen.getByLabelText('24h high, $4,500.00')).toBeOnTheScreen();
    expect(screen.getByLabelText('24h low, $4,000.00')).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('1W'));
    await settle();
    expect(screen.getByLabelText('7d high, $4,500.00')).toBeOnTheScreen();
  });

  it('puts a falling price in words and without a sign', async () => {
    const falling: HistoryResult = {
      ok: true,
      history: {
        asOfMs: 1,
        points: [
          { atMs: 1, usdE18: 4500n * e18 },
          { atMs: 2, usdE18: 4000n * e18 },
        ],
      },
    };
    await show(mainnet(jest.fn().mockResolvedValue(falling)), mainnetRow);
    expect(screen.getByLabelText(/^Down \$500\.00 \(11\.11%\) today/)).toBeOnTheScreen();
  });

  it('stars and unstars the token and remembers it', async () => {
    const wallet = mainnet(jest.fn().mockResolvedValue(chartAnswer));
    await show(wallet, mainnetRow);
    await fireEvent.press(screen.getByLabelText(kit.star));
    expect(wallet.persona.get().starred).toEqual(['1:native']);
    await fireEvent.press(screen.getByLabelText(kit.unstar));
    expect(wallet.persona.get().starred).toEqual([]);
  });
});

describe('TokenDetailScreen on a test network', () => {
  it('centres the no-price note under the price area', async () => {
    await show(testServices({ priceClient: { list: jest.fn(), history: jest.fn() } }), row);
    expect(screen.getByTestId('token-no-price')).toHaveStyle({ textAlign: 'center' });
  });

  it('keeps the whole page and swaps only the chart for the no-price note', async () => {
    const history = jest.fn();
    const onApprovals = jest.fn();
    const onHistory = jest.fn();
    const wallet = testServices({ priceClient: { list: jest.fn(), history } });
    await show(wallet, row, { onApprovals, onHistory });
    expect(screen.getByText(words.noPrice)).toBeOnTheScreen();
    expect(screen.queryByTestId('price-chart')).toBeNull();
    expect(screen.queryByLabelText(words.priceRange)).toBeNull();
    expect(history).not.toHaveBeenCalled();
    expect(screen.getByText(kit.yourBalance)).toBeOnTheScreen();
    expect(screen.getByText('1.5 ETH')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('tile-approvals'));
    await fireEvent.press(screen.getByTestId('tile-history'));
    expect(onApprovals).toHaveBeenCalledTimes(1);
    expect(onHistory).toHaveBeenCalledTimes(1);
  });

  it('hides the stats section when no stat has a value to show', async () => {
    await show(testServices(), row);
    expect(screen.queryByText(kit.statsHeading)).toBeNull();
    expect(screen.queryByLabelText('Market cap, —')).toBeNull();
  });
});

describe('TokenDetailScreen small page', () => {
  it('offers Send and Receive on a test network token', async () => {
    const onSend = jest.fn();
    const onReceive = jest.fn();
    await show(testServices(), row, { onSend, onReceive });
    await fireEvent.press(screen.getByLabelText(kit.send));
    await fireEvent.press(screen.getByLabelText(kit.receive));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onReceive).toHaveBeenCalledTimes(1);
  });

  it('says none is held, with Receive as the one action', async () => {
    const onReceive = jest.fn();
    await show(testServices(), { ...row, balance: 0n, amount: '0' }, { onReceive });
    expect(screen.getByText(kit.zero.title('ETH', 'Sepolia'))).toBeOnTheScreen();
    expect(screen.getByText(kit.zero.body)).toBeOnTheScreen();
    expect(screen.queryByLabelText(kit.send)).toBeNull();
    await fireEvent.press(screen.getByLabelText(kit.receive));
    expect(onReceive).toHaveBeenCalledTimes(1);
  });

  it('turns Send off while offline and says so in a banner', async () => {
    const onSend = jest.fn();
    const wallet = testServices();
    wallet.connectivity.set({ offline: true });
    await show(wallet, row, { onSend });
    expect(screen.getByText(kit.offline.bannerTitle)).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText(kit.send));
    expect(onSend).not.toHaveBeenCalled();
  });
});

describe('TokenDetailScreen details', () => {
  it('keeps the contract behind a collapsed Details row', async () => {
    await show(testServices(), { ...unlisted, token: usdc, listed: true, symbol: 'USDC' });
    expect(screen.queryByText(usdc)).toBeNull();
    await fireEvent.press(screen.getByText(words.details));
    expect(screen.getByText(words.network)).toBeOnTheScreen();
    expect(screen.getAllByText('Sepolia')).toHaveLength(1);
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

describe('TokenDetailScreen unlisted, hidden and added', () => {
  it('warns about an unlisted token with the badge, the price line and the banner', async () => {
    await show(testServices(), unlisted);
    expect(screen.getByText(kit.unlisted.badge)).toBeOnTheScreen();
    expect(screen.getByText(kit.unlisted.price)).toBeOnTheScreen();
    expect(screen.getByText(kit.unlisted.bannerTitle)).toBeOnTheScreen();
  });

  it('does not warn about a listed token', async () => {
    await show(testServices(), row);
    expect(screen.queryByText(kit.unlisted.badge)).toBeNull();
  });

  it('hides in one tap with a toast, then offers Show on Home', async () => {
    const wallet = testServices();
    await show(wallet, unlisted);
    await fireEvent.press(screen.getByText(kit.hide));
    expect(wallet.persona.get().tokenChoices[`11155111:${other}`]).toBe('hidden');
    expect(await screen.findByText(kit.hidden.toast('XYZ'))).toBeOnTheScreen();
    expect(screen.getByText(kit.hidden.bannerTitle)).toBeOnTheScreen();
    expect(screen.getByText(kit.showOnHome)).toBeOnTheScreen();
  });

  it('shows a hidden token again in one tap, and the hide button then reads Hide again', async () => {
    const wallet = testServices();
    wallet.persona.set((data) => ({
      ...data,
      tokenChoices: { [`11155111:${other}`]: 'hidden' },
    }));
    await show(wallet, unlisted);
    expect(screen.getByText(kit.hidden.badge)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(kit.showOnHome));
    expect(wallet.persona.get().tokenChoices[`11155111:${other}`]).toBe('shown');
    expect(await screen.findByText(kit.hidden.shownToast('XYZ'))).toBeOnTheScreen();
    expect(screen.getByText(kit.hideAgain)).toBeOnTheScreen();
  });

  it('names the app that added a hidden token and removes it from the list', async () => {
    const wallet = testServices();
    wallet.persona.set((data) => ({
      ...data,
      tokenChoices: { [`11155111:${other}`]: 'hidden' },
      discovered: [
        {
          chainId: 11155111,
          address: other,
          symbol: 'XYZ',
          name: 'Xyz',
          decimals: 18,
          addedBy: { app: 'Uniswap', atMs: wallet.nowMs() - 120_000 },
        },
      ],
    }));
    await show(wallet, { ...unlisted, balance: 0n, amount: '0' });
    expect(screen.getByText(kit.added.bannerTitle('Uniswap'))).toBeOnTheScreen();
    expect(screen.getByText(kit.added.sub('Uniswap', '2 min ago'))).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(kit.added.remove));
    expect(wallet.persona.get().discovered).toEqual([]);
    expect(await screen.findByText(kit.added.removedToast('XYZ'))).toBeOnTheScreen();
  });

  it('offers no hide control for the native coin', async () => {
    await show(testServices(), row);
    expect(screen.queryByText(kit.hide)).toBeNull();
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
          onApprovals={() => undefined}
          onHistory={() => undefined}
          onHome={() => undefined}
        />
      </WalletProvider>,
    );
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();
    expect(screen.queryByText(kit.missing.title)).toBeNull();
  });

  it('never shows a blank screen and goes back to Home', async () => {
    const onHome = jest.fn();
    await show(testServices(), undefined, { onHome });
    expect(screen.getByText(kit.missing.title)).toBeOnTheScreen();
    expect(screen.getByText(kit.missing.body)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(kit.missing.back));
    expect(onHome).toHaveBeenCalledTimes(1);
  });
});

describe('TokenDetailScreen when it cannot send', () => {
  it('turns Send and Receive off and gives the reason once under them', async () => {
    const onSend = jest.fn();
    const onReceive = jest.fn();
    await render(
      <WalletProvider services={testServices()}>
        <TokenDetailScreen
          row={row}
          blocked="This is a vault. Start a withdrawal from the Vault tab."
          onBack={() => undefined}
          onSend={onSend}
          onReceive={onReceive}
          onApprovals={() => undefined}
          onHistory={() => undefined}
          onHome={() => undefined}
        />
      </WalletProvider>,
    );
    await settle();
    expect(screen.getByTestId('token-blocked')).toHaveTextContent(
      'This is a vault. Start a withdrawal from the Vault tab.',
    );
    await fireEvent.press(screen.getByRole('button', { name: words.send }));
    await fireEvent.press(screen.getByRole('button', { name: words.receive }));
    expect(onSend).not.toHaveBeenCalled();
    expect(onReceive).not.toHaveBeenCalled();
  });

  it('turns Approvals off for a vault, which holds none, and keeps History on', async () => {
    const onApprovals = jest.fn();
    const onHistory = jest.fn();
    await render(
      <WalletProvider services={mainnet(jest.fn().mockResolvedValue(chartAnswer))}>
        <TokenDetailScreen
          row={mainnetRow}
          blocked="This is a vault. Start a withdrawal from the Vault tab."
          noApprovals
          onBack={() => undefined}
          onSend={() => undefined}
          onReceive={() => undefined}
          onApprovals={onApprovals}
          onHistory={onHistory}
          onHome={() => undefined}
        />
      </WalletProvider>,
    );
    await settle();
    await fireEvent.press(screen.getByTestId('tile-approvals'));
    await fireEvent.press(screen.getByTestId('tile-history'));
    expect(onApprovals).not.toHaveBeenCalled();
    expect(onHistory).toHaveBeenCalledTimes(1);
  });

  it('keeps Approvals and History on for a watched wallet, which can still read them', async () => {
    const onApprovals = jest.fn();
    await render(
      <WalletProvider services={mainnet(jest.fn().mockResolvedValue(chartAnswer))}>
        <TokenDetailScreen
          row={mainnetRow}
          blocked="This wallet is watch only. Vigil can't send or receive for it."
          onBack={() => undefined}
          onSend={() => undefined}
          onReceive={() => undefined}
          onApprovals={onApprovals}
          onHistory={() => undefined}
          onHome={() => undefined}
        />
      </WalletProvider>,
    );
    await settle();
    await fireEvent.press(screen.getByTestId('tile-approvals'));
    expect(onApprovals).toHaveBeenCalledTimes(1);
  });

  it('leaves both on and says nothing when nothing blocks it', async () => {
    await show(testServices(), row);
    expect(screen.queryByTestId('token-blocked')).toBeNull();
  });
});
