import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { StyleSheet } from 'react-native';

import { confirmHold } from '../../../test/fakes/hold';
import { theme } from '../../theme';
import { ChecksStep, type ChecksStepProps, type ChecksSummary } from './ChecksStep';

// The dot grids run a frame loop that the fake clock would spin through for the whole 15 second
// ladder; their own tests cover the drawing, so here they only report which figure they show.
jest.mock('../../components/DotMatrix', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    DotMatrix: ({ pattern }: { pattern: string }) => <View testID={`dots-${pattern}`} />,
  };
});

jest.mock('../../components/useReducedMotion', () => ({
  useReducedMotion: () => false,
  useScreenReaderEnabled: () => false,
}));

const summary: ChecksSummary = {
  amount: '0.25 ETH',
  symbol: 'ETH',
  fiat: null,
  recipientName: 'Ana',
  address: '0x71C90e3a8F21bD4c7709Ab1e44e2b9d05c7e8a3F',
  from: { name: 'Main', address: '0x8F3a91C2d1e07Bb4c2a9F0e11D3c0000004e2B00' },
  networkName: 'Sepolia',
  fee: {
    headline: 'about $0.03',
    row: 'about $0.03',
    exact: 'up to 0.0000252 ETH',
    rowDetail: 'up to 0.0000252 ETH',
    both: 'about $0.03 (up to 0.0000252 ETH)',
  },
  technical: {
    chainId: 11155111,
    nonce: 41,
    gasLimit: '21,000',
    maxPrice: '1.2 gwei',
    contract: null,
    data: '0x02f86a',
  },
  knownAddress: 'sent',
  plainTransfer: true,
};

function setup(props: Partial<ChecksStepProps> = {}) {
  const handlers = {
    onSign: jest.fn(),
    onTimeout: jest.fn(),
    onKeepWaiting: jest.fn(),
    onCancel: jest.fn(),
  };
  const view = (
    <ChecksStep
      view={{ kind: 'result', outcome: 'safe' }}
      sources={2}
      summary={summary}
      cautions={[]}
      signing={false}
      error={null}
      attempt={0}
      {...handlers}
      {...props}
    />
  );
  return { handlers, view };
}

describe('ChecksStep results', () => {
  it('shows what is sent and to whom in full, and signs with a white hold', async () => {
    const { view, handlers } = setup();
    await render(view);
    expect(screen.queryByTestId('risk-badge')).toBeNull();
    expect(screen.getByText('−0.25 ETH')).toBeOnTheScreen();
    expect(screen.getByText('to Ana \u00b7 0x71C9\u20268a3F')).toBeOnTheScreen();
    expect(screen.getByText('From')).toBeOnTheScreen();
    expect(screen.getByText('Main \u00b7 0x8F3a\u20262B00')).toBeOnTheScreen();
    expect(screen.getByText('Arrives in about 12 seconds')).toBeOnTheScreen();
    const card = StyleSheet.flatten(screen.getByTestId('checks-card').props['style']) as {
      borderRadius: number;
    };
    expect(card.borderRadius).toBe(theme.radius.tile);
    expect(screen.getByText('About $0.03')).toBeOnTheScreen();
    expect(screen.getByText('Hold to sign')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('checks-hold'));
    expect(handlers.onSign).not.toHaveBeenCalled();
    await confirmHold('checks-hold');
    expect(handlers.onSign).toHaveBeenCalledTimes(1);
  });

  it('keeps chain id, gas and raw data out of the first view', async () => {
    await render(setup().view);
    expect(screen.queryByText(/11155111/)).toBeNull();
    expect(screen.queryByText(/gwei/)).toBeNull();
    expect(screen.queryByText('0x02f86a')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByText('11155111')).toBeOnTheScreen();
    expect(screen.getByText('Max fee per unit of gas')).toBeOnTheScreen();
    expect(screen.getByText('41 \u00b7 read from the chain')).toBeOnTheScreen();
    expect(screen.getByText('1.2 gwei')).toBeOnTheScreen();
    // The whole address, in groups of four, with its ends set bold.
    expect(
      screen.getByLabelText('Address 71C9 0e3a 8F21 bD4c 7709 Ab1e 44e2 b9d0 5c7e 8a3F'),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('checks-recipient-address-edge')).toBeOnTheScreen();
    // The raw bytes sit one step further in.
    expect(screen.queryByText('0x02f86a')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Technical data' }));
    expect(screen.getByText('0x02f86a')).toBeOnTheScreen();
  });

  it('shows the summary rows while the checks are still running, with the checks pending', async () => {
    await render(setup({ view: { kind: 'scanning' } }).view);
    expect(screen.getByText('You send')).toBeOnTheScreen();
    expect(screen.getByText('Network fee')).toBeOnTheScreen();
    expect(screen.getByText('Checking with 2 sources')).toBeOnTheScreen();
    expect(screen.getByTestId('checks-hold')).toBeDisabled();
  });

  it('shows every digit of a long amount', async () => {
    const amount = '0.003006885244561614 ETH';
    await render(setup({ summary: { ...summary, amount } }).view);
    expect(screen.getByText(`−${amount}`)).toBeOnTheScreen();
  });

  it('asks to check, lists why and needs a red hold when the app raised a caution', async () => {
    await render(
      setup({ view: { kind: 'result', outcome: 'caution' }, cautions: ['recipient_is_contract'] })
        .view,
    );
    expect(screen.getByTestId('checks-reasons')).toBeOnTheScreen();
    expect(screen.getByTestId('checks-hold')).toBeOnTheScreen();
    expect(screen.getByText('Hold to sign anyway')).toBeOnTheScreen();
  });

  it('never makes signing easier when the simulation could not answer', async () => {
    await render(setup({ view: { kind: 'result', outcome: 'unavailable' } }).view);
    expect(screen.getByText("Couldn't check this transaction")).toBeOnTheScreen();
    expect(
      screen.getByText("We couldn't simulate this. Sign only if you trust the recipient."),
    ).toBeOnTheScreen();
    expect(screen.getByText('Hold to sign anyway')).toBeOnTheScreen();
  });

  it('draws the unavailable state as the design does: banner first, a warn check, no badge', async () => {
    await render(setup({ view: { kind: 'result', outcome: 'unavailable' } }).view);
    expect(screen.getByLabelText(/^Simulated, Couldn't simulate/)).toBeOnTheScreen();
    expect(screen.queryByTestId('risk-badge')).toBeNull();
    const tree = JSON.stringify(screen.toJSON());
    expect(tree.indexOf('checks-unavailable')).toBeLessThan(tree.indexOf('checks-card'));
  });

  it('shows the blocked banner with its reason and no way to sign', async () => {
    await render(setup({ view: { kind: 'blocked', reason: 'This looks like a drainer.' } }).view);
    expect(screen.getByText('Signing is blocked')).toBeOnTheScreen();
    expect(screen.getByText('This looks like a drainer.')).toBeOnTheScreen();
    expect(screen.queryByText('What to do instead')).toBeNull();
    expect(screen.queryByTestId('checks-hold')).toBeNull();
    expect(screen.queryByText(/Hold to sign/)).toBeNull();
  });

  it('says signing failed and that nothing was sent, keeping the action available', async () => {
    await render(setup({ error: "Couldn't sign. Nothing was sent. Try again." }).view);
    expect(screen.getByText("Couldn't sign. Nothing was sent. Try again.")).toBeOnTheScreen();
    expect(screen.getByTestId('checks-hold')).toBeEnabled();
  });

  it('shows the hold busy while the native sheet is up', async () => {
    await render(setup({ signing: true }).view);
    expect(screen.getByTestId('checks-hold')).toBeBusy();
  });
});

describe('ChecksStep scanning and the slow ladder', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('shows how many sources are being asked and keeps the hold dimmed until they answer', async () => {
    await render(setup({ view: { kind: 'scanning' } }).view);
    expect(screen.getByText('Checking with 2 sources')).toBeOnTheScreen();
    expect(screen.getByTestId('checks-hold')).toBeDisabled();
    expect(screen.getByText('Hold to sign')).toBeOnTheScreen();
  });

  it('explains at 2 s, then offers Keep waiting and Cancel at 10 s', async () => {
    const { view, handlers } = setup({ view: { kind: 'scanning' } });
    await render(view);
    await act(() => {
      jest.advanceTimersByTime(2100);
    });
    expect(screen.getByText('Checking this transaction…')).toBeOnTheScreen();
    await act(() => {
      jest.advanceTimersByTime(8000);
    });
    expect(screen.getAllByText('Taking longer than usual').length).toBeGreaterThan(0);
    await fireEvent.press(screen.getByRole('button', { name: 'Keep waiting' }));
    expect(handlers.onKeepWaiting).toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(handlers.onCancel).toHaveBeenCalled();
  });

  it('gives up after 15 s and reports it so the stage can show the unavailable caution', async () => {
    const { view, handlers } = setup({ view: { kind: 'scanning' } });
    await render(view);
    await act(() => {
      jest.advanceTimersByTime(15_100);
    });
    expect(handlers.onTimeout).toHaveBeenCalled();
  });
});

describe('ChecksStep rows and check lines', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('draws the token and network logos and says whose network gets the fee', async () => {
    await render(setup().view);
    expect(screen.getAllByTestId('token-avatar', { includeHiddenElements: true })).toHaveLength(2);
    expect(screen.getByText('Paid to Sepolia, not to Vigil')).toBeOnTheScreen();
    expect(screen.getByText('up to 0.0000252 ETH')).toBeOnTheScreen();
  });

  it('lists the checks while they run, each without a result yet', async () => {
    await render(setup({ view: { kind: 'scanning' } }).view);
    expect(screen.getByTestId('checks-list')).toBeOnTheScreen();
    expect(screen.getByLabelText('Simulated, checking')).toBeOnTheScreen();
    expect(screen.queryByText('Only this ETH leaves')).toBeNull();
    expect(screen.getAllByTestId('dots-scan', { includeHiddenElements: true })).toHaveLength(3);
  });

  it('lands each result in turn once the answer is in', async () => {
    await render(setup().view);
    expect(screen.queryByText('Only this ETH leaves')).toBeNull();
    await act(() => {
      jest.advanceTimersByTime(650);
    });
    expect(screen.getByText('Only this ETH leaves')).toBeOnTheScreen();
    expect(screen.queryByText('Sent here before')).toBeNull();
    await act(() => {
      jest.advanceTimersByTime(480);
    });
    expect(screen.getByText('Sent here before')).toBeOnTheScreen();
    await act(() => {
      jest.advanceTimersByTime(480);
    });
    expect(screen.getByText('Plain transfer')).toBeOnTheScreen();
    expect(screen.getAllByTestId('dots-check', { includeHiddenElements: true })).toHaveLength(3);
    expect(screen.queryByTestId('dots-scan', { includeHiddenElements: true })).toBeNull();
  });

  it('speaks every result as soon as the answer is in, whatever has landed on screen', async () => {
    await render(setup().view);
    expect(screen.getByLabelText('Simulated, Only this ETH leaves')).toBeOnTheScreen();
    expect(screen.getByLabelText('Known address, Sent here before')).toBeOnTheScreen();
  });
});

describe('ChecksStep card against the kit', () => {
  it('draws the sending wallet as its identicon, not a wallet glyph', async () => {
    const { view } = setup();
    await render(view);
    expect(screen.getByTestId('identicon', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('keeps the fee value short enough to sit on one line on a test network', async () => {
    const { view } = setup({
      summary: {
        ...summary,
        fee: {
          headline: 'a small amount of test ETH',
          row: 'test ETH',
          exact: 'up to 0.0000004 ETH',
          rowDetail: '0.0000004 ETH',
          both: 'up to 0.0000004 ETH',
        },
      },
    });
    await render(view);
    expect(screen.getByText('Test ETH')).toBeOnTheScreen();
    expect(screen.queryByText('A small amount of test ETH')).toBeNull();
    expect(screen.getByText('0.0000004 ETH')).toBeOnTheScreen();
  });

  it('pulls Details up under the card by the step gap', async () => {
    const { view } = setup();
    await render(view);
    expect(screen.getByTestId('checks-details')).toHaveStyle({ marginTop: -theme.space['3'] });
  });
});
