import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { StyleSheet } from 'react-native';

import { confirmHold } from '../../../test/fakes/hold';
import { theme } from '../../theme';
import { ChecksStep, type ChecksStepProps, type ChecksSummary } from './ChecksStep';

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
  networkName: 'Sepolia',
  fee: {
    headline: 'about $0.03',
    exact: 'up to 0.0000252 ETH',
    both: 'about $0.03 (up to 0.0000252 ETH)',
  },
  technical: {
    chainId: 11155111,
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
  it('says Looks safe, shows what is sent and to whom in full, and signs with a white hold', async () => {
    const { view, handlers } = setup();
    await render(view);
    expect(screen.getByText('Looks safe')).toBeOnTheScreen();
    expect(screen.getByText('−0.25 ETH')).toBeOnTheScreen();
    expect(screen.getByText('Ana receives')).toBeOnTheScreen();
    expect(screen.getByTestId('checks-recipient')).toBeOnTheScreen();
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
    expect(screen.getByText('Sepolia · 11155111')).toBeOnTheScreen();
    expect(screen.getByText('1.2 gwei')).toBeOnTheScreen();
    expect(screen.getByText('0x02f86a')).toBeOnTheScreen();
  });

  it('asks to check, lists why and needs a red hold when the app raised a caution', async () => {
    await render(
      setup({ view: { kind: 'result', outcome: 'caution' }, cautions: ['recipient_is_contract'] })
        .view,
    );
    expect(screen.getByText('Check this')).toBeOnTheScreen();
    expect(screen.getByTestId('checks-reasons')).toBeOnTheScreen();
    expect(screen.getByTestId('checks-hold')).toBeOnTheScreen();
    expect(screen.getByText('Hold to sign anyway')).toBeOnTheScreen();
  });

  it('never makes signing easier when the simulation could not answer', async () => {
    await render(setup({ view: { kind: 'result', outcome: 'unavailable' } }).view);
    expect(screen.getByText("Couldn't check this transaction")).toBeOnTheScreen();
    expect(
      screen.getByText("Vigil couldn't simulate it. You can still send it if you're sure."),
    ).toBeOnTheScreen();
    expect(screen.getByText('Hold to sign anyway')).toBeOnTheScreen();
  });

  it('shows Blocked with a reason and what to do, and no way to sign', async () => {
    await render(setup({ view: { kind: 'blocked', reason: 'This looks like a drainer.' } }).view);
    expect(screen.getAllByText('Blocked').length).toBeGreaterThan(0);
    expect(screen.getByText('This looks like a drainer.')).toBeOnTheScreen();
    expect(screen.getByText('What to do instead')).toBeOnTheScreen();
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

  it('shows how many sources are being asked and offers no way to sign yet', async () => {
    await render(setup({ view: { kind: 'scanning' } }).view);
    expect(screen.getByText('Checking with 2 sources')).toBeOnTheScreen();
    expect(screen.queryByTestId('checks-hold')).toBeNull();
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
