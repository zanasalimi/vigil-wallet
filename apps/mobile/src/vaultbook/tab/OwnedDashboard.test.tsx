import { fireEvent, render, screen } from '@testing-library/react-native';

import { applyDrafts } from '../../alerts/state';
import { emptyAlerts } from '../../alerts/types';
import { alertsCopy } from '../../copy/alerts';
import { theme } from '../../theme';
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
    onDeposit: jest.fn(),
    onMove: jest.fn(),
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

describe('OwnedDashboard, open alert', () => {
  const alert = applyDrafts(
    emptyAlerts,
    [
      {
        key: 'vault_config_changed|84532|0xv|1',
        kind: 'vault_config_changed',
        level: 'caution',
        chainId: 84532,
        address: '0x1111111111111111111111111111111111111111',
        role: 'vault',
        nonce: '1',
        flagId: '1',
        blockNumber: 1n,
        facts: {},
        count: 1,
      },
    ],
    1000,
  ).data.items[0];

  it('says the vault settings changed, the same as its card in the list, and opens the alert', async () => {
    const onOpenAlert = jest.fn();
    await setup({ ...(alert === undefined ? {} : { alert }), onOpenAlert });
    expect(screen.getByText(alertsCopy.vault.configTitle)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(alertsCopy.newAlert.view));
    expect(onOpenAlert).toHaveBeenCalledWith('vault_config_changed|84532|0xv|1');
  });

  it('shows no notice when nothing is open', async () => {
    await setup();
    expect(screen.queryByTestId('vault-alert-notice')).toBeNull();
  });
});

describe('OwnedDashboard', () => {
  it('shows the balance, the held card and the guardian; the bar carries the name', async () => {
    await setup();
    expect(screen.getByRole('header', { name: '5.0000 ETH' })).toBeOnTheScreen();
    expect(screen.getByText('5.0000 ETH')).toBeOnTheScreen();
    // The unit sits apart from the figures, as on the home balance.
    expect(screen.queryByText(/\dETH/)).toBeNull();
    expect(screen.getByTestId('vault-held')).toBeOnTheScreen();
    expect(screen.getByText('Held in the vault')).toBeOnTheScreen();
    expect(screen.getByText('Wait before money leaves')).toBeOnTheScreen();
    expect(screen.getByText('48 hours')).toBeOnTheScreen();
    expect(screen.getByText('Guardian')).toBeOnTheScreen();
    expect(screen.getByText('Sam')).toBeOnTheScreen();
  });

  it('holds the actions in one grouped card, with the wait on the Withdraw row', async () => {
    await setup();
    expect(screen.getByTestId('vault-actions')).toBeOnTheScreen();
    expect(screen.getByTestId('vault-withdraw')).toHaveTextContent('Waits 48 hours', {
      exact: false,
    });
  });

  it('sets the network note in regular weight so it fits one line like the kit', async () => {
    await setup();
    const note = screen.getByText(/money leaves after a 48-hour wait/);
    expect(note).toHaveStyle({ fontFamily: 'Geist-Regular' });
  });

  it('shows no queue section until something waits', async () => {
    await setup();
    expect(screen.queryByText('Waiting to leave')).toBeNull();
    expect(screen.queryByText('No withdrawals waiting')).toBeNull();
  });

  it('opens the vault address from the Deposit row, listed first', async () => {
    const { props } = await setup();
    await fireEvent.press(screen.getByText('Deposit'));
    expect(props.onDeposit).toHaveBeenCalledTimes(1);
  });

  it('keeps Deposit available when withdrawing is blocked', async () => {
    const { props } = await setup({ vault: vaultSummary({ status: 'no-guardian' }) });
    await fireEvent.press(screen.getByText('Deposit'));
    expect(props.onDeposit).toHaveBeenCalledTimes(1);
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
    expect(screen.getByLabelText('23h 59m 00s')).toBeOnTheScreen();
    expect(screen.getByText('Withdraw 2 ETH')).toBeOnTheScreen();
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

  it('draws the held coins on 32 point avatars in rows 60 points tall, as the kit does', async () => {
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
    const row = screen.getByTestId('vault-held-USDC');
    expect(row).toHaveStyle({ minHeight: theme.size['row-min'] });
    expect(screen.getByTestId('vault-held')).toHaveStyle({
      paddingHorizontal: theme.space['4'],
      paddingVertical: theme.space['1.5'],
    });
    expect(screen.getAllByTestId('token-avatar', { includeHiddenElements: true })[0]).toHaveStyle({
      width: 32,
      height: 32,
    });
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

  it('opens the move to a new phone from its row', async () => {
    const { props } = await setup();
    await fireEvent.press(screen.getByText('Move to a new phone'));
    expect(props.onMove).toHaveBeenCalledTimes(1);
  });

  it('has no More menu', async () => {
    await setup();
    expect(screen.queryByText('More')).toBeNull();
  });

  it('opens the handover code from the Guardian row while the new guardian has not joined', async () => {
    const { props } = await setup({ vault: vaultSummary({ status: 'waiting-to-join' }) });
    await fireEvent.press(screen.getByTestId('vault-guardian'));
    expect(props.onHandover).toHaveBeenCalledTimes(1);
    expect(props.onReplace).not.toHaveBeenCalled();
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
