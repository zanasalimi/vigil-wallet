import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { testServices } from '../../../test/fakes/services';
import { fakeVaultsService } from '../../../test/fakes/vaultsService';
import { WalletProvider } from '../../wallet/context';
import { VaultsProvider } from '../context';

import { formatClock, formatDayDate, formatWeekdayClock } from '../../time/time';
import type { WithdrawQuote } from '../service';
import { WithdrawView, type WithdrawViewProps } from './WithdrawView';

// The dot grids run a frame loop that the fake clock would spin through; their own tests cover the
// drawing, so here they only report which figure they show.
jest.mock('../../components/DotMatrix', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    DotMatrix: ({ pattern }: { pattern: string }) => <View testID={`dots-${pattern}`} />,
  };
});

const to = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const eth = 10n ** 18n;
const quote: WithdrawQuote = {
  feeWei: 10n ** 13n,
  hours: 24,
  readyAt: 9_000,
  simulated: true,
};

function setup(over: Partial<WithdrawViewProps> = {}) {
  const calls = {
    quote: jest.fn(),
    start: jest.fn(),
    receive: jest.fn(),
    keep: jest.fn(),
    later: jest.fn(),
    done: jest.fn(),
    back: jest.fn(),
  };
  const ui = (
    <WithdrawView
      vaultName="My vault"
      guardianName="Sam"
      held={5n * eth}
      symbol="ETH"
      decimals={18}
      feeBalance={eth}
      offline={false}
      ownAddress={to}
      ownName="Main"
      nowMs={() => 27_204_000}
      chainId={84532}
      quote={{ status: 'idle' }}
      start={{ status: 'idle' }}
      phase="idle"
      onQuote={calls.quote}
      onStart={calls.start}
      onReceive={calls.receive}
      onKeepWaiting={calls.keep}
      onCheckLater={calls.later}
      onDone={calls.done}
      onBack={calls.back}
      {...over}
    />
  );
  return { calls, ui };
}

async function fill(amount: string) {
  for (const key of amount) {
    await fireEvent.press(
      screen.getByRole('button', { name: key === '.' ? 'Decimal point' : key }),
    );
  }
}

describe('WithdrawView destination', () => {
  it('has no address field: money leaves only to this wallet', async () => {
    await render(setup().ui);
    expect(screen.queryByLabelText('Send to')).toBeNull();
  });

  it('quotes to the wallet address and names it in the review', async () => {
    const { calls } = await toReview({ quote: { status: 'ready', quote } });
    expect(calls.quote).toHaveBeenCalledWith(eth, to);
    expect(screen.getByText('to Main · 0xd8dA…6045')).toBeOnTheScreen();
  });
});

describe('WithdrawView form', () => {
  it('shows the balance with four places beside the coin', async () => {
    await render(setup({ held: 9_200_000_000_000_000_000n }).ui);
    expect(screen.getByText('· 9.2000')).toBeOnTheScreen();
    expect(screen.getByText('Available 9.2000 ETH')).toBeOnTheScreen();
  });

  it('names the vault the money comes from and what it holds', async () => {
    await render(setup().ui);
    expect(screen.getByText(/ETH in /)).toBeOnTheScreen();
    expect(screen.getByTestId('withdraw-asset')).toBeOnTheScreen();
    expect(screen.getByText('Available 5.0000 ETH')).toBeOnTheScreen();
  });

  it('disabled: Review waits for a valid amount', async () => {
    const { calls, ui } = setup();
    await render(ui);
    await fireEvent.press(screen.getByText('Review'));
    expect(calls.quote).not.toHaveBeenCalled();
  });

  it('error: refuses more than the vault holds', async () => {
    await render(setup().ui);
    await fill('6');
    expect(screen.getByText("That's more than the vault holds.")).toBeOnTheScreen();
  });

  it('fills the quick amounts from what the vault holds', async () => {
    await render(setup().ui);
    await fireEvent.press(screen.getByRole('button', { name: '50%' }));
    expect(screen.getByTestId('amount-value')).toHaveTextContent('2.5 ETH');
    await fireEvent.press(screen.getByRole('button', { name: 'Max' }));
    expect(screen.getByTestId('amount-value')).toHaveTextContent('5 ETH');
  });

  it('asks for a quote with bigint wei and moves to the review', async () => {
    const { calls, ui } = setup();
    await render(ui);
    await fill('1.5');
    await fireEvent.press(screen.getByText('Review'));
    expect(calls.quote).toHaveBeenCalledWith(1_500_000_000_000_000_000n, to);
    expect(screen.getByTestId('withdraw-review')).toBeOnTheScreen();
  });

  it('disabled: no guardian means no withdrawal', async () => {
    await render(setup({ guardianName: null }).ui);
    expect(screen.getByTestId('withdraw-no-guardian')).toBeOnTheScreen();
    await fill('1');
    expect(screen.getByText('Review')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Review'));
    expect(screen.queryByTestId('withdraw-review')).toBeNull();
  });

  it('offline: says so and keeps Review off', async () => {
    const { calls, ui } = setup({ offline: true });
    await render(ui);
    expect(screen.getByText('Connect to the internet to start a withdrawal.')).toBeOnTheScreen();
    await fill('1');
    await fireEvent.press(screen.getByText('Review'));
    expect(calls.quote).not.toHaveBeenCalled();
  });
});

async function toReview(over: Partial<WithdrawViewProps>) {
  const made = setup(over);
  const view = await render(made.ui);
  await fill('1');
  await fireEvent.press(screen.getByText('Review'));
  return { ...made, view };
}

describe('WithdrawView review', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('loading: skeleton while the quote is read', async () => {
    await toReview({ quote: { status: 'loading' } });
    expect(screen.getByTestId('withdraw-quote-loading')).toBeOnTheScreen();
  });

  it('draws the guardian, the amount with its token and the network it moves on', async () => {
    await toReview({ quote: { status: 'ready', quote } });
    expect(screen.getByTestId('withdraw-mascot')).toBeOnTheScreen();
    expect(screen.getByText('You withdraw')).toBeOnTheScreen();
    expect(screen.getByText('1 ETH')).toBeOnTheScreen();
    expect(
      screen.getAllByTestId('token-avatar-network', { includeHiddenElements: true })[0],
    ).toBeOnTheScreen();
    expect(screen.getByText('Network')).toBeOnTheScreen();
    expect(screen.getByText('Base Sepolia')).toBeOnTheScreen();
    expect(screen.getByText('Test network, no real value')).toBeOnTheScreen();
  });

  it('gives the date it arrives, not just how long the wait is', async () => {
    await toReview({ quote: { status: 'ready', quote } });
    expect(screen.getByText('Arrives')).toBeOnTheScreen();
    expect(screen.getByText(formatDayDate(quote.readyAt * 1000))).toBeOnTheScreen();
    expect(screen.getByText(formatClock(quote.readyAt * 1000))).toBeOnTheScreen();
    expect(screen.getByText('After the 24-hour wait')).toBeOnTheScreen();
    expect(screen.queryByText('Takes 24 h')).toBeNull();
  });

  it('shows the fee as a ceiling rounded up, paid in the test coin', async () => {
    await toReview({
      quote: { status: 'ready', quote: { ...quote, feeWei: 366_572_443_504n } },
    });
    expect(screen.getByText('Network fee')).toBeOnTheScreen();
    expect(screen.getByText('Up to 0.0000004 ETH')).toBeOnTheScreen();
    expect(screen.getByText('Paid in test ETH')).toBeOnTheScreen();
    expect(screen.getAllByText('Test ETH').length).toBeGreaterThanOrEqual(2);
  });

  it('lists the checks with where the money goes and who can stop it', async () => {
    await toReview({ quote: { status: 'ready', quote } });
    expect(screen.getByText('Details')).toBeOnTheScreen();
    const checks = screen.getByTestId('withdraw-checks');
    expect(checks).toBeOnTheScreen();
    await act(() => {
      jest.advanceTimersByTime(3_000);
    });
    expect(screen.getByText('Only this ETH leaves the vault')).toBeOnTheScreen();
    expect(screen.getByText('Goes to your own wallet')).toBeOnTheScreen();
    expect(screen.getByText('Main')).toBeOnTheScreen();
    expect(screen.getByText('Sam can stop it')).toBeOnTheScreen();
    expect(screen.getByText(`Until ${formatWeekdayClock(quote.readyAt * 1000)}`)).toBeOnTheScreen();
  });

  it('keeps the hold off until the checks have landed, then lets it start the wait', async () => {
    await toReview({ quote: { status: 'ready', quote } });
    expect(screen.getByRole('button', { name: /Hold to start the wait/ })).toBeDisabled();
    await act(() => {
      jest.advanceTimersByTime(3_000);
    });
    expect(screen.getByRole('button', { name: /Hold to start the wait/ })).toBeEnabled();
  });

  it('has no release-now button where there is no camera to read the answer', async () => {
    await toReview({ quote: { status: 'ready', quote } });
    expect(screen.queryByText('Release now with your guardian')).toBeNull();
  });

  describe('release now', () => {
    const releaseNow = {
      vaultId: 'aa',
      permission: 'granted' as const,
      onRequestPermission: jest.fn(),
      renderCamera: () => <Text>camera</Text>,
      readText: () => Promise.resolve(''),
      onCopy: jest.fn(),
    };

    async function review(over: Partial<WithdrawViewProps> = {}) {
      const startEarlyRelease = jest.fn(() =>
        Promise.resolve({ ok: false, reason: 'rejected' } as const),
      );
      const service = fakeVaultsService({ startEarlyRelease });
      const made = setup({ quote: { status: 'ready', quote }, releaseNow, ...over });
      await render(
        <WalletProvider services={testServices()}>
          <VaultsProvider service={service}>{made.ui}</VaultsProvider>
        </WalletProvider>,
      );
      await fill('1');
      await fireEvent.press(screen.getByText('Review'));
      return { ...made, startEarlyRelease };
    }

    it('sits under the hold, off until the checks have landed', async () => {
      await review();
      expect(screen.getByRole('button', { name: 'Release now with your guardian' })).toBeDisabled();
      await act(() => {
        jest.advanceTimersByTime(3_000);
      });
      expect(screen.getByRole('button', { name: 'Release now with your guardian' })).toBeEnabled();
    });

    it('opens the release page for the amount under review, signs nothing yet, and goes back', async () => {
      const { startEarlyRelease } = await review();
      await act(() => {
        jest.advanceTimersByTime(3_000);
      });
      await fireEvent.press(screen.getByTestId('withdraw-release-now'));
      expect(screen.getByText('Release now with Sam')).toBeOnTheScreen();
      expect(screen.getByText('1.0000 ETH arrives in Main')).toBeOnTheScreen();
      expect(startEarlyRelease).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
      expect(screen.getByTestId('withdraw-review')).toBeOnTheScreen();
    });
  });

  it('error: a failed quote offers a retry', async () => {
    const { calls } = await toReview({ quote: { status: 'error', reason: 'timeout' } });
    await fireEvent.press(screen.getByText('Try again'));
    expect(calls.quote).toHaveBeenLastCalledWith(eth, to);
  });

  it('disabled: low fee money lists what to add and offers Receive', async () => {
    const { calls } = await toReview({ quote: { status: 'ready', quote }, feeBalance: 0n });
    expect(screen.getByText('Add 0.00001 ETH for fees')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Receive'));
    expect(calls.receive).toHaveBeenCalled();
  });

  it('simulated: the first check says Simulated and the hold is the ordinary one', async () => {
    await toReview({ quote: { status: 'ready', quote } });
    await act(() => {
      jest.advanceTimersByTime(3_000);
    });
    expect(screen.getByLabelText('Simulated, Only this ETH leaves the vault')).toBeOnTheScreen();
    expect(screen.queryByTestId('withdraw-unsimulated')).toBeNull();
    expect(screen.getByRole('button', { name: /Hold to start the wait/ })).toBeEnabled();
  });

  it('not simulated: amber banner, a warn check and a red hold to sign anyway', async () => {
    await toReview({ quote: { status: 'ready', quote: { ...quote, simulated: false } } });
    await act(() => {
      jest.advanceTimersByTime(3_000);
    });
    expect(screen.getByTestId('withdraw-unsimulated')).toBeOnTheScreen();
    expect(screen.getByText("Couldn't check this transaction")).toBeOnTheScreen();
    expect(screen.getByLabelText("Simulated, Couldn't simulate")).toBeOnTheScreen();
    expect(screen.queryByLabelText(/Only this ETH leaves/)).toBeNull();
    expect(screen.getByText('Hold to sign anyway')).toBeOnTheScreen();
    expect(screen.queryByText('Hold to start the wait')).toBeNull();
  });

  it('slow: names the work, then offers Keep waiting and Check later', async () => {
    const { calls, view } = await toReview({
      quote: { status: 'ready', quote },
      start: { status: 'working' },
      phase: 'explain',
    });
    expect(screen.getByText('Starting your withdrawal...')).toBeOnTheScreen();
    const stuck = setup({
      quote: { status: 'ready', quote },
      start: { status: 'working' },
      phase: 'stuck',
    });
    await view.rerender(stuck.ui);
    await fireEvent.press(screen.getByText('Check later'));
    expect(stuck.calls.later).toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Keep waiting'));
    expect(stuck.calls.keep).toHaveBeenCalled();
    expect(calls.later).not.toHaveBeenCalled();
  });

  it('error: a failed start says nothing moved', async () => {
    await toReview({
      quote: { status: 'ready', quote },
      start: { status: 'error', reason: 'unavailable' },
    });
    expect(screen.getByTestId('withdraw-start-error')).toHaveTextContent(
      "Couldn't start the withdrawal. Nothing moved. Try again.",
    );
  });

  it('result: names the amount, where and when it arrives, and who can stop it', async () => {
    const readyAt = 200_000;
    await render(setup({ start: { status: 'done', hours: 48, readyAt, value: eth } }).ui);
    expect(screen.getByText('The wait has started')).toBeOnTheScreen();
    expect(
      screen.getByText(
        `1.0000 ETH reaches Main on ${formatDayDate(readyAt * 1000)} at ${formatClock(readyAt * 1000)}. Sam can stop it until then.`,
      ),
    ).toBeOnTheScreen();
  });

  it('result: counts down on a card with the hour bars and both ends of the wait', async () => {
    const readyAt = 200_000;
    await render(setup({ start: { status: 'done', hours: 48, readyAt, value: eth } }).ui);
    expect(screen.getByText('Unlocks in')).toBeOnTheScreen();
    expect(screen.getByTestId('queue-clock')).toBeOnTheScreen();
    expect(screen.getAllByTestId(/^queue-tick-/)).toHaveLength(48);
    expect(screen.getByText('Started just now')).toBeOnTheScreen();
    expect(screen.getByText(formatWeekdayClock(readyAt * 1000))).toBeOnTheScreen();
    expect(screen.getByTestId('withdraw-done-mascot')).toBeOnTheScreen();
  });
});
