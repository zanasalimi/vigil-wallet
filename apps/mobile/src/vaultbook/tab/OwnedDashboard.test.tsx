import { fireEvent, render, screen } from '@testing-library/react-native';

import { testnet, vaultSummary } from '../../../test/fakes/vaultsService';
import { OwnedDashboard, type OwnedDashboardProps } from './OwnedDashboard';

const now = 100_000;
const eth = 10n ** 18n;

async function setup(overrides: Partial<OwnedDashboardProps> = {}) {
  const props: OwnedDashboardProps = {
    vault: vaultSummary({ name: 'Savings', peerName: 'Sam' }),
    network: testnet,
    gas: { balance: eth, perStop: 10n ** 13n },
    offline: false,
    checkedAt: now - 120,
    now,
    ios: false,
    busy: false,
    phase: 'idle',
    onWithdraw: jest.fn(),
    onTopUp: jest.fn(),
    onReplace: jest.fn(),
    onHandover: jest.fn(),
    onAddGuardian: jest.fn(),
    onRelease: jest.fn(),
    onKeepWaiting: jest.fn(),
    onCheckLater: jest.fn(),
    ...overrides,
  };
  const view = await render(<OwnedDashboard {...props} />);
  return { props, ...view };
}

describe('OwnedDashboard', () => {
  it('shows the name with an Owner chip, the balance and the guardian', async () => {
    await setup();
    expect(screen.getByText('Savings')).toBeOnTheScreen();
    expect(screen.getByText('Owner')).toBeOnTheScreen();
    expect(screen.getAllByText('5.0000 ETH')).toHaveLength(2);
    expect(screen.getByTestId('vault-held')).toBeOnTheScreen();
    expect(screen.getByText('Held in the vault')).toBeOnTheScreen();
    expect(screen.getByText('Wait before money leaves')).toBeOnTheScreen();
    expect(screen.getByText('48 hours')).toBeOnTheScreen();
    expect(screen.getByText('Guardian')).toBeOnTheScreen();
    expect(screen.getByText('Sam')).toBeOnTheScreen();
    expect(screen.getByText('Fees come from this wallet.')).toBeOnTheScreen();
  });

  it('holds the actions in one grouped card, with the wait on the Withdraw row', async () => {
    await setup();
    expect(screen.getByTestId('vault-actions')).toBeOnTheScreen();
    expect(screen.getByTestId('vault-withdraw')).toHaveTextContent('Waits 48 hours', {
      exact: false,
    });
  });

  it('shows an empty queue', async () => {
    await setup();
    expect(screen.getByText('No withdrawals waiting')).toBeOnTheScreen();
    expect(
      screen.getByText('When you start a withdrawal, it waits here before it goes through.'),
    ).toBeOnTheScreen();
  });

  it('starts a withdrawal from the Withdraw row', async () => {
    const { props } = await setup();
    await fireEvent.press(screen.getByText('Withdraw'));
    expect(props.onWithdraw).toHaveBeenCalledTimes(1);
  });

  it('lists a waiting withdrawal with its countdown and no cancel for the owner', async () => {
    const queue = [
      { nonce: 4n, value: 2n * eth, to: `0x${'ab'.repeat(20)}`, readyAt: now + 86_340 },
    ];
    await setup({ vault: vaultSummary({ status: 'waiting', queue }) });
    expect(screen.getByText('Ready in 23 h 59 min')).toBeOnTheScreen();
    expect(screen.getByText('2 ETH')).toBeOnTheScreen();
    expect(screen.queryByText('Cancel')).toBeNull();
    expect(screen.queryByText('Release')).toBeNull();
  });

  it('offers Release once a withdrawal is due', async () => {
    const queue = [{ nonce: 4n, value: eth, to: `0x${'ab'.repeat(20)}`, readyAt: now - 5 }];
    const { props } = await setup({ vault: vaultSummary({ status: 'waiting', queue }) });
    await fireEvent.press(screen.getByText('Release'));
    expect(props.onRelease).toHaveBeenCalledWith(4n);
  });

  it('lists each token the vault holds under Held in the vault', async () => {
    await setup({
      vault: vaultSummary({
        tokens: [
          {
            address: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
            symbol: 'USDC',
            name: 'USD Coin',
            decimals: 6,
            balance: 7_367_880_000n,
          },
        ],
      }),
    });
    expect(screen.getByTestId('vault-held-USDC')).toBeOnTheScreen();
    expect(screen.getByText('USD Coin')).toBeOnTheScreen();
    expect(screen.getByText('7,367.88 USDC')).toBeOnTheScreen();
  });

  it('opens the guardian change from the Guardian row', async () => {
    const { props } = await setup();
    await fireEvent.press(screen.getByTestId('vault-guardian'));
    expect(props.onReplace).toHaveBeenCalled();
  });

  it('disables Withdraw with a reason when there is no guardian', async () => {
    const { props } = await setup({ vault: vaultSummary({ status: 'no-guardian' }) });
    expect(screen.getByText('Add a guardian to withdraw.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Withdraw'));
    expect(props.onWithdraw).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Add a guardian'));
    expect(props.onAddGuardian).toHaveBeenCalledTimes(1);
  });

  it('disables Withdraw with a reason when the fee money is short', async () => {
    const { props } = await setup({ gas: { balance: 0n, perStop: 10n ** 13n } });
    expect(screen.getByText('Add fees to withdraw.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Withdraw'));
    expect(props.onWithdraw).not.toHaveBeenCalled();
  });

  it('says when the guardian has not checked in', async () => {
    await setup({ vault: vaultSummary({ status: 'not-reachable', readAt: now - 7_200 }) });
    expect(screen.getByText("Your guardian's phone hasn't checked in for 2 h.")).toBeOnTheScreen();
  });

  it('opens More with the actions that apply', async () => {
    const { props } = await setup();
    await fireEvent.press(screen.getByText('More'));
    await fireEvent.press(screen.getByText('Top up'));
    expect(props.onTopUp).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText('More'));
    await fireEvent.press(screen.getByText('Replace guardian'));
    expect(props.onReplace).toHaveBeenCalledTimes(1);
  });

  it('shows the handover code only when a replaced guardian has not joined', async () => {
    await setup({ vault: vaultSummary({ status: 'waiting-to-join' }) });
    await fireEvent.press(screen.getByText('More'));
    expect(screen.getByText('Show handover code')).toBeOnTheScreen();
  });

  it('hides the handover code on a settled vault', async () => {
    await setup();
    await fireEvent.press(screen.getByText('More'));
    expect(screen.queryByText('Show handover code')).toBeNull();
  });

  it('offers the move to a new guardian key on a legacy vault', async () => {
    const { props } = await setup({ vault: vaultSummary({ legacyKey: true }) });
    await fireEvent.press(screen.getByText('More'));
    await fireEvent.press(screen.getByText('Move to a new guardian key'));
    expect(props.onReplace).toHaveBeenCalledTimes(1);
  });

  it('warns on a vault that does not match what was set up', async () => {
    await setup({ vault: vaultSummary({ status: 'mismatch' }) });
    expect(
      screen.getByText("This vault doesn't match what was set up. Don't send funds to it."),
    ).toBeOnTheScreen();
    expect(screen.queryByText('Withdraw')).toBeNull();
  });

  it('says what we saw while offline', async () => {
    await setup({ offline: true });
    expect(screen.getByText('Showing what we saw 2 min ago.')).toBeOnTheScreen();
  });

  it('shows the iPhone delay footnote on iOS only', async () => {
    await setup({ ios: true });
    expect(screen.getByTestId('ios-delay-note')).toBeOnTheScreen();
  });

  it('shows no delay footnote on Android', async () => {
    await setup({ ios: false });
    expect(screen.queryByTestId('ios-delay-note')).toBeNull();
  });

  it('keeps Withdraw busy and explains after 2 s', async () => {
    await setup({ busy: true, phase: 'explain' });
    expect(screen.getByText('Sending to the network...')).toBeOnTheScreen();
  });

  it('offers Keep waiting and Check later when stuck', async () => {
    const { props } = await setup({ busy: true, phase: 'stuck' });
    await fireEvent.press(screen.getByText('Keep waiting'));
    await fireEvent.press(screen.getByText('Check later'));
    expect(props.onKeepWaiting).toHaveBeenCalledTimes(1);
    expect(props.onCheckLater).toHaveBeenCalledTimes(1);
  });
});
