import { act, fireEvent, render, screen } from '@testing-library/react-native';

import type { HomeRow } from '../../home/model';
import type { FeeEstimate } from '../../send/useFeeEstimate';
import { amountMessage, AmountStep, type AmountStepProps } from './AmountStep';

jest.mock('../../components/useReducedMotion', () => ({
  useReducedMotion: () => false,
  useScreenReaderEnabled: () => false,
}));

const ether = 10n ** 18n;

const eth: HomeRow = {
  key: 'eth',
  chainId: 11155111,
  chainName: 'Sepolia',
  token: null,
  symbol: 'ETH',
  name: 'Ether',
  displayName: 'Ether',
  decimals: 18,
  balance: (125n * ether) / 100n,
  amount: '1.2500',
  fiat: null,
  fiatE18: null,
  change: null,
  listed: true,
  hiddenReason: null,
  lookalikeOf: null,
  rawName: 'Ether',
};

const ready: FeeEstimate = { kind: 'ready', maxFee: 25_200_000_000_000n };

function setup(props: Partial<AmountStepProps> = {}) {
  const handlers = {
    onChooseAsset: jest.fn(),
    onChangeText: jest.fn(),
    onRetryFee: jest.fn(),
    onFeeNoteSeen: jest.fn(),
    onReview: jest.fn(),
  };
  const view = (
    <AmountStep
      asset={eth}
      choosing={false}
      recipientChecked
      walletName="Main"
      nativeBalance={eth.balance}
      text=""
      fee={ready}
      chainName="Sepolia"
      nativeSymbol="ETH"
      priceUsdE18={null}
      nativePriceUsdE18={null}
      testnet={false}
      offline={false}
      reviewing={false}
      problem={null}
      feeNoteSeen
      {...handlers}
      {...props}
    />
  );
  return { handlers, view };
}

describe('AmountStep', () => {
  it('names the asset and the balance and keeps Review off with the reason beside it', async () => {
    await render(setup().view);
    expect(screen.getByLabelText('Choose asset, ETH on Sepolia')).toBeOnTheScreen();
    expect(screen.getByText('Available 1.2500 ETH')).toBeOnTheScreen();
    expect(screen.getByTestId('send-review')).toBeDisabled();
    expect(screen.getByText('Enter an amount to continue.')).toBeOnTheScreen();
  });

  it('shows the fee as dollars first with the exact amount under Details', async () => {
    await render(
      setup({ text: '0.5', nativePriceUsdE18: 1200n * ether, priceUsdE18: 1200n * ether }).view,
    );
    expect(screen.getByText('Network fee')).toBeOnTheScreen();
    expect(screen.getByTestId('send-fee-value')).toHaveTextContent('about $0.03');
    expect(screen.getByTestId('send-fee-row')).toHaveStyle({ alignItems: 'center' });
    expect(screen.queryByText(/up to 0.0000252 ETH/)).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByText('Network fee up to 0.0000252 ETH')).toBeOnTheScreen();
    expect(screen.getByText(/about \$600.00/)).toBeOnTheScreen();
  });

  it('shows the fixed fee figure on a test network, with no dollars', async () => {
    await render(setup({ testnet: true }).view);
    expect(screen.getByTestId('send-fee-value')).toHaveTextContent(/^\d\.\d+ ETH$/);
    expect(screen.queryByText(/\$/)).toBeNull();
  });

  it('hands the amount in base units to Review as a bigint', async () => {
    const { view, handlers } = setup({ text: '0.5' });
    await render(view);
    expect(screen.getByTestId('send-review')).toBeEnabled();
    await fireEvent.press(screen.getByTestId('send-review'));
    expect(handlers.onReview).toHaveBeenCalledWith(ether / 2n);
  });

  it('fills the pad from Max, leaving the network fee behind', async () => {
    const { view, handlers } = setup();
    await render(view);
    await fireEvent.press(screen.getByRole('button', { name: 'Max' }));
    // Four places, cut down: the pad never holds the long tail of an 18-decimal balance.
    expect(handlers.onChangeText).toHaveBeenCalledWith('1.2499');
  });

  it('fills a quarter and a half to the same four places', async () => {
    const { view, handlers } = setup();
    await render(view);
    await fireEvent.press(screen.getByRole('button', { name: '25%' }));
    expect(handlers.onChangeText).toHaveBeenLastCalledWith('0.3124');
    await fireEvent.press(screen.getByRole('button', { name: '50%' }));
    expect(handlers.onChangeText).toHaveBeenLastCalledWith('0.6249');
  });

  it('waits for the fee before a share of the native balance can be filled', async () => {
    const { view, handlers } = setup({ fee: { kind: 'loading' } });
    await render(view);
    await fireEvent.press(screen.getByRole('button', { name: 'Max' }));
    expect(handlers.onChangeText).not.toHaveBeenCalled();
  });

  it('still fills a token share while the fee is loading', async () => {
    const token: HomeRow = {
      ...eth,
      key: 'usdc',
      token: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
      symbol: 'USDC',
      decimals: 6,
      balance: 12_345_678n,
    };
    const { view, handlers } = setup({ asset: token, fee: { kind: 'loading' } });
    await render(view);
    await fireEvent.press(screen.getByRole('button', { name: 'Max' }));
    expect(handlers.onChangeText).toHaveBeenCalledWith('12.34');
  });

  it('says so, and keeps Review off, when the native balance cannot cover the fee', async () => {
    const dust: HomeRow = { ...eth, balance: 10_000_000_000_000n };
    const { view, handlers } = setup({ asset: dust, nativeBalance: dust.balance });
    await render(view);
    expect(screen.getByTestId('send-amount-error')).toHaveTextContent(
      'Your ETH is too low to send anything after the network fee.',
    );
    expect(screen.getByTestId('send-review')).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Max' }));
    expect(handlers.onChangeText).not.toHaveBeenCalled();
  });

  it('says what is held and what can be sent when the amount is too big', async () => {
    await render(setup({ text: '2' }).view);
    expect(screen.getByText('More than you can send. The most is 1.2499 ETH.')).toBeOnTheScreen();
    expect(screen.getByTestId('send-review')).toBeDisabled();
  });

  it('says how much more is needed for the fee', async () => {
    await render(setup({ text: '1', nativeBalance: ether }).view);
    expect(
      screen.getByText('Main needs 0.0000252 more ETH to cover the network fee.'),
    ).toBeOnTheScreen();
  });

  it('shows Review as working while the check runs', async () => {
    await render(setup({ text: '0.5', reviewing: true }).view);
    expect(screen.getByTestId('send-review')).toBeBusy();
  });

  it('keeps Review off offline and says to connect, while the amount stays', async () => {
    await render(setup({ text: '0.5', offline: true }).view);
    expect(screen.getByTestId('send-review')).toBeDisabled();
    expect(screen.getAllByText('Connect to the internet to send.').length).toBeGreaterThan(0);
  });

  it('shows the plain reason a review failed', async () => {
    await render(setup({ text: '0.5', problem: 'This transfer would fail: reverted.' }).view);
    expect(screen.getByTestId('send-problem')).toHaveTextContent(
      'This transfer would fail: reverted.',
    );
  });

  it('explains who gets the fee the first time', async () => {
    await render(setup({ feeNoteSeen: false }).view);
    expect(
      screen.getByText('The network fee goes to the network, not to Vigil.'),
    ).toBeOnTheScreen();
  });

  it('puts the token logo in the asset pill', async () => {
    await render(setup().view);
    expect(screen.getByTestId('token-avatar', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('rounds the available balance down to four places as the kit does', async () => {
    const dust: HomeRow = { ...eth, balance: 1_699_973_199_044_000n };
    await render(setup({ asset: dust }).view);
    expect(screen.getByText('Available 0.0016 ETH')).toBeOnTheScreen();
  });

  it('opens the asset drawer from the pill, which names the asset and its network', async () => {
    const { view, handlers } = setup();
    await render(view);
    const pill = screen.getByRole('button', { name: 'Choose asset, ETH on Sepolia' });
    expect(pill).toBeOnTheScreen();
    await fireEvent.press(pill);
    expect(handlers.onChooseAsset).toHaveBeenCalled();
  });

  it('keeps the balance out of the pill, once, in the available line', async () => {
    await render(setup().view);
    expect(screen.getAllByText(/1\.2500/)).toHaveLength(1);
  });

  it('keeps Review off until the recipient has been checked for this asset', async () => {
    const { view, handlers } = setup({ text: '0.5', recipientChecked: false });
    await render(view);
    expect(screen.getByTestId('send-review')).toBeDisabled();
    expect(screen.getByText('Checking the recipient on this network...')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('send-review'));
    expect(handlers.onReview).not.toHaveBeenCalled();
  });

  it('turns Review on once the recipient is checked and the fee is known', async () => {
    const { view, handlers } = setup({ text: '0.5' });
    await render(view);
    expect(screen.getByTestId('send-review')).toBeEnabled();
    await fireEvent.press(screen.getByTestId('send-review'));
    expect(handlers.onReview).toHaveBeenCalledWith(ether / 2n);
  });

  it('says it is checking while the review is prepared', async () => {
    await render(setup({ text: '0.5', reviewing: true }).view);
    expect(screen.getByRole('button', { name: 'Checking...' })).toBeBusy();
  });

  it('shows the fee as one centred line with the first-time note as a caption', async () => {
    await render(setup({ text: '0.5', feeNoteSeen: false }).view);
    expect(screen.getByTestId('send-fee-note')).toHaveStyle({ textAlign: 'center' });
    expect(screen.queryByRole('button', { name: 'Got it' })).toBeNull();
  });

  it('marks the note as seen when the person goes on to review', async () => {
    const { view, handlers } = setup({ text: '0.5', feeNoteSeen: false });
    await render(view);
    await fireEvent.press(screen.getByTestId('send-review'));
    expect(handlers.onFeeNoteSeen).toHaveBeenCalled();
  });
});

describe('AmountStep fee estimate', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('holds the fee line as a skeleton, explains at 2 s and offers Try again at 10 s', async () => {
    const { view, handlers } = setup({ text: '0.5', fee: { kind: 'loading' } });
    await render(view);
    expect(screen.getByTestId('send-fee-skeleton')).toBeOnTheScreen();
    expect(screen.getByTestId('send-review')).toBeDisabled();
    await act(() => {
      jest.advanceTimersByTime(2100);
    });
    expect(screen.getByText('Estimating the fee…')).toBeOnTheScreen();
    await act(() => {
      jest.advanceTimersByTime(8000);
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(handlers.onRetryFee).toHaveBeenCalled();
  });

  it('keeps sending hard when the fee cannot be estimated and offers Try again', async () => {
    const { view, handlers } = setup({ text: '0.5', fee: { kind: 'down' } });
    await render(view);
    expect(screen.getAllByText("Couldn't estimate the fee. Try again.").length).toBeGreaterThan(0);
    expect(screen.getByText('Review stays off until the fee is known.')).toBeOnTheScreen();
    expect(screen.queryByText('Estimating the fee…')).toBeNull();
    expect(screen.getByTestId('send-review')).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(handlers.onRetryFee).toHaveBeenCalled();
  });
});

describe('amountMessage over balance', () => {
  it('shows the most that can be sent in the balance format, rounded down', () => {
    // A balance of 0.012 ETH less a fee leaves 0.012027...: the full digits must not reach the screen.
    const balance = 12_027_540_978_246_458n;
    const held = { ...eth, balance };
    const message = amountMessage({ kind: 'over-balance' }, held, 'ETH', 'Main', balance);
    expect(message).toBe('More than you can send. The most is 0.0120 ETH.');
  });

  it('never rounds the maximum up past what is owned', () => {
    const balance = 1_999_999_999_999_999_999n;
    const held = { ...eth, balance };
    const message = amountMessage({ kind: 'over-balance' }, held, 'ETH', 'Main', balance);
    expect(message).toBe('More than you can send. The most is 1.9999 ETH.');
  });
});
