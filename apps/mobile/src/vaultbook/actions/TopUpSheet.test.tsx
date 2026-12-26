import { fireEvent, render, screen } from '@testing-library/react-native';

import { TopUpSheet, type TopUpSheetProps } from './TopUpSheet';
import { copy } from '../../copy/copy';

const eth = 10n ** 18n;
const plan = { have: eth, need: eth / 100n, cap: eth / 10n, leftover: 0n };

async function setup(overrides: Partial<TopUpSheetProps> = {}) {
  const props: TopUpSheetProps = {
    visible: true,
    target: 'guardian',
    symbol: 'ETH',
    decimals: 18,
    plan,
    status: 'idle',
    phase: 'idle',
    onTopUp: jest.fn(),
    onReceive: jest.fn(),
    onReturnLeftover: jest.fn(),
    onRetry: jest.fn(),
    onKeepWaiting: jest.fn(),
    onDismiss: jest.fn(),
    ...overrides,
  };
  const view = await render(<TopUpSheet {...props} />);
  return { props, ...view };
}

describe('TopUpSheet', () => {
  it('asks for fees with what the wallet has and what is missing', async () => {
    await setup();
    expect(screen.getByText('Add fees')).toBeOnTheScreen();
    expect(
      screen.getByText(
        'Your wallet pays the network fee. You have 1 ETH, this needs about 0.01 ETH more.',
      ),
    ).toBeOnTheScreen();
    expect(screen.queryByText(/more than a guardian account needs/)).toBeNull();
  });

  it('sends exactly the missing amount', async () => {
    const { props } = await setup();
    await fireEvent.press(screen.getByText('Top up 0.01 ETH'));
    expect(props.onTopUp).toHaveBeenCalledWith(plan.need);
  });

  it('names the wallet that pays', async () => {
    await setup({ payerName: 'Savings' });
    expect(screen.getByTestId('topup-payer')).toHaveTextContent('From Savings');
  });

  it('names the vault when topping up a vault', async () => {
    await setup({ target: 'vault', vaultName: 'Savings' });
    expect(screen.getByText('Add funds to Savings')).toBeOnTheScreen();
  });

  it('cautions above the cap and still lets the person go on', async () => {
    const { props } = await setup({ plan: { ...plan, need: eth } });
    expect(
      screen.getByText(
        "This is more than a guardian account needs. Funds sent there can't be moved back except as fees.",
      ),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Top up 1 ETH'));
    expect(props.onTopUp).toHaveBeenCalledWith(eth);
  });

  it('points to Receive when the funds are not on this phone', async () => {
    const { props } = await setup({ plan: { ...plan, have: 0n } });
    expect(screen.getByText('Receive ETH to this wallet')).toBeOnTheScreen();
    expect(screen.queryByText('Top up 0.01 ETH')).toBeNull();
    await fireEvent.press(screen.getByText('Receive'));
    expect(props.onReceive).toHaveBeenCalled();
  });

  it('offers to return leftover fees and says what it links', async () => {
    const { props } = await setup({ plan: { ...plan, leftover: eth / 1000n } });
    expect(
      screen.getByText(
        'This links the wallet account that pays to this guardian account on the network.',
      ),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Return leftover fees'));
    expect(props.onReturnLeftover).toHaveBeenCalled();
  });

  it('hides the leftover action when nothing is left', async () => {
    await setup();
    expect(screen.queryByText('Return leftover fees')).toBeNull();
  });

  it('shows a skeleton while the plan loads', async () => {
    await setup({ plan: null, status: 'loading' });
    expect(screen.getByTestId('topup-loading')).toBeOnTheScreen();
  });

  it('says what went wrong and lets the person try again', async () => {
    const { props } = await setup({ status: 'error' });
    expect(screen.getByText("Couldn't send. Nothing moved. Try again.")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Try again'));
    expect(props.onRetry).toHaveBeenCalled();
  });

  it('says the network sources disagree when that is why nothing was sent', async () => {
    await setup({ status: 'sources-disagree' });
    expect(screen.getByRole('alert')).toHaveTextContent(copy.network.sourcesDisagreeBlocked);
  });

  it('disables the send while offline and says why', async () => {
    await setup({ status: 'offline' });
    expect(screen.getByText('Connect to the internet to add fees.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Top up 0.01 ETH' })).toBeDisabled();
  });

  it('walks the slow ladder while sending', async () => {
    const { rerender, props } = await setup({ status: 'sending', phase: 'explain' });
    expect(screen.getByText('Sending...')).toBeOnTheScreen();
    await rerender(<TopUpSheet {...props} status="sending" phase="stuck" />);
    await fireEvent.press(screen.getByText('Keep waiting'));
    expect(props.onKeepWaiting).toHaveBeenCalled();
    expect(screen.getByText('Check later')).toBeOnTheScreen();
  });

  it('says so when the plan could not be read, with a way to try again', async () => {
    const { props } = await setup({ plan: null, status: 'error' });
    expect(screen.getByText("Couldn't send. Nothing moved. Try again.")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Try again'));
    expect(props.onRetry).toHaveBeenCalledTimes(1);
  });

  it('asks to connect when the plan could not be read offline', async () => {
    await setup({ plan: null, status: 'offline' });
    expect(screen.getByText('Connect to the internet to add fees.')).toBeOnTheScreen();
  });
});
