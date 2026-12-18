import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import type { WithdrawQuote } from '../service';
import { WithdrawView, type WithdrawViewProps } from './WithdrawView';

const to = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const eth = 10n ** 18n;
const quote: WithdrawQuote = {
  feeWei: 10n ** 13n,
  hours: 24,
  readyAt: 9_000,
  needsGuardianFrame: false,
  early: false,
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
      quote={{ status: 'idle' }}
      start={{ status: 'idle' }}
      phase="idle"
      renderEarly={() => <Text>scan here</Text>}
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

async function fill(amount: string, address: string) {
  for (const key of amount) {
    await fireEvent.press(
      screen.getByRole('button', { name: key === '.' ? 'Decimal point' : key }),
    );
  }
  await fireEvent.changeText(screen.getByLabelText('Send to'), address);
}

describe('WithdrawView destination', () => {
  const own = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';

  it("starts at this wallet's own address and lets it be changed", async () => {
    const { calls, ui } = setup({ ownAddress: own });
    await render(ui);
    expect(screen.getByLabelText('Send to')).toHaveDisplayValue(own);
    await fireEvent.changeText(screen.getByLabelText('Send to'), 'nope');
    expect(screen.getByLabelText('Send to')).toHaveDisplayValue('nope');
    expect(calls.quote).not.toHaveBeenCalled();
  });

  it('leaves the field empty when the wallet address is not known', async () => {
    await render(setup().ui);
    expect(screen.getByLabelText('Send to')).toHaveDisplayValue('');
  });
});

describe('WithdrawView form', () => {
  it('names the vault the money comes from and what it holds', async () => {
    await render(setup().ui);
    expect(screen.getByText(/ETH in /)).toBeOnTheScreen();
    expect(screen.getByTestId('withdraw-asset')).toBeOnTheScreen();
    expect(screen.getByText('Available 5 ETH')).toBeOnTheScreen();
  });

  it('disabled: Review waits for a valid amount and address', async () => {
    const { calls, ui } = setup();
    await render(ui);
    await fireEvent.press(screen.getByText('Review'));
    expect(calls.quote).not.toHaveBeenCalled();
    await fill('1', 'nope');
    expect(screen.getByText("That isn't a valid address.")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Review'));
    expect(calls.quote).not.toHaveBeenCalled();
  });

  it('error: refuses more than the vault holds', async () => {
    await render(setup().ui);
    await fill('6', to);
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
    await fill('1.5', to);
    await fireEvent.press(screen.getByText('Review'));
    expect(calls.quote).toHaveBeenCalledWith(1_500_000_000_000_000_000n, to, false);
    expect(screen.getByTestId('withdraw-review')).toBeOnTheScreen();
  });

  it('disabled: no guardian means no withdrawal', async () => {
    await render(setup({ guardianName: null }).ui);
    expect(screen.getByTestId('withdraw-no-guardian')).toBeOnTheScreen();
    await fill('1', to);
    expect(screen.getByText('Review')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Review'));
    expect(screen.queryByTestId('withdraw-review')).toBeNull();
  });

  it('offline: says so and keeps Review off', async () => {
    const { calls, ui } = setup({ offline: true });
    await render(ui);
    expect(screen.getByText('Connect to the internet to start a withdrawal.')).toBeOnTheScreen();
    await fill('1', to);
    await fireEvent.press(screen.getByText('Review'));
    expect(calls.quote).not.toHaveBeenCalled();
  });
});

async function toReview(over: Partial<WithdrawViewProps>) {
  const made = setup(over);
  const view = await render(made.ui);
  await fill('1', to);
  await fireEvent.press(screen.getByText('Review'));
  return { ...made, view };
}

describe('WithdrawView review', () => {
  it('loading: skeleton while the quote is read', async () => {
    await toReview({ quote: { status: 'loading' } });
    expect(screen.getByTestId('withdraw-quote-loading')).toBeOnTheScreen();
  });

  it('shows amount, wait, fee and who can stop it', async () => {
    await toReview({ quote: { status: 'ready', quote } });
    expect(screen.getByText('You withdraw')).toBeOnTheScreen();
    expect(screen.getByText('Takes 24 h')).toBeOnTheScreen();
    expect(screen.getByText('0.00001 ETH')).toBeOnTheScreen();
    expect(screen.getByText('Sam can stop it until then')).toBeOnTheScreen();
  });

  it('error: a failed quote offers a retry', async () => {
    const { calls } = await toReview({ quote: { status: 'error', reason: 'timeout' } });
    await fireEvent.press(screen.getByText('Try again'));
    expect(calls.quote).toHaveBeenLastCalledWith(eth, to, false);
  });

  it('disabled: low fee money lists what to add and offers Receive', async () => {
    const { calls } = await toReview({ quote: { status: 'ready', quote }, feeBalance: 0n });
    expect(screen.getByText('Add 0.00001 ETH for fees')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Receive'));
    expect(calls.receive).toHaveBeenCalled();
  });

  it('shows the guardian step when the quote needs the guardian first', async () => {
    await toReview({
      quote: { status: 'ready', quote: { ...quote, needsGuardianFrame: true, early: true } },
    });
    expect(screen.getByText('Your guardian answers first')).toBeOnTheScreen();
    expect(screen.getByText('scan here')).toBeOnTheScreen();
    expect(screen.getByText('Right away')).toBeOnTheScreen();
    expect(screen.queryByText(/Hold to/)).toBeNull();
  });

  it('offers to release now and goes back to waiting', async () => {
    const { calls } = await toReview({ quote: { status: 'ready', quote } });
    await fireEvent.press(screen.getByText('Release now with your guardian'));
    expect(calls.quote).toHaveBeenLastCalledWith(eth, to, true);
  });

  it('a released withdrawal says it is sent', async () => {
    await render(setup({ start: { status: 'released' } }).ui);
    expect(screen.getByText('Sent')).toBeOnTheScreen();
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

  it('result: tells how long until it is ready and who can stop it', async () => {
    await render(setup({ start: { status: 'done', hours: 24 } }).ui);
    expect(screen.getByText('The wait has started')).toBeOnTheScreen();
    expect(screen.getByText('Ready in 24 h. Sam can stop it until then.')).toBeOnTheScreen();
  });
});
