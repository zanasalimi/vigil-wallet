import { act, fireEvent, render, screen, within } from '@testing-library/react-native';

import { copy } from '../copy/copy';
import type { ApprovalsState, ChainView } from '../approvals/controller';
import type { ApprovalRow } from '../approvals/rows';
import { copy } from '../copy/copy';
import { ApprovalsView, type ApprovalsViewProps } from './ApprovalsView';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const now = 1_800_000_000_000;
const day = 86_400_000;

function row(overrides: Partial<ApprovalRow> = {}): ApprovalRow {
  return {
    key: '11155111|erc20|usdc|router|',
    chainId: 11155111,
    token: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
    spender: '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E',
    standard: 'erc20',
    tokenId: null,
    amount: 5_000_000n,
    confirmed: true,
    revocable: true,
    tokenListed: true,
    approvedAtMs: now - 3 * day,
    risk: { level: 'safe', badge: 'verified', reasons: [] },
    symbol: 'USDC',
    decimals: 6,
    ...overrides,
  };
}

function chain(overrides: Partial<ChainView> = {}): ChainView {
  return {
    chainId: 11155111,
    name: 'Sepolia',
    status: 'ready',
    rows: [],
    cached: false,
    riskComplete: true,
    updatedAtMs: now,
    ...overrides,
  };
}

function props(
  chains: ChainView[],
  overrides: Partial<ApprovalsViewProps> = {},
): ApprovalsViewProps {
  const state: ApprovalsState = { chains, revoking: new Set(), notice: null };
  return {
    state,
    nowMs: now,
    watchOnly: false,
    onRevoke: jest.fn(),
    onRetry: jest.fn(),
    onDismissNotice: jest.fn(),
    ...overrides,
  };
}

const risky = row({
  key: 'risky',
  spender: '0x7a9F000000000000000000000000000000002cE0',
  risk: { level: 'red', badge: 'not_a_contract', reasons: ['spender_is_eoa'] },
  amount: 2n ** 256n - 1n,
});

describe('ApprovalsView', () => {
  it('lists each approval with its amount, age and badge word', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [row(), risky] })])} />);
    expect(screen.getByText('Verified')).toBeOnTheScreen();
    expect(screen.getByText('Not a contract')).toBeOnTheScreen();
    expect(screen.getByText('5 USDC · 3 days')).toBeOnTheScreen();
    expect(screen.getByText('Unlimited USDC · 3 days')).toBeOnTheScreen();
    expect(screen.getByText('2 approvals')).toBeOnTheScreen();
  });

  it('says Unverified token on the row and in the detail for a token outside the list', async () => {
    const odd = row({ key: 'odd', tokenListed: false });
    await render(<ApprovalsView {...props([chain({ rows: [odd] })])} />);
    expect(screen.getByText('5 USDC · 3 days · Unverified token')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('approval-odd'));
    expect(screen.getAllByText('Unverified token').length).toBeGreaterThan(0);
  });

  it('says some spenders were not checked when the server could not check them all', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [row()], riskComplete: false })])} />);
    expect(screen.getByText(copy.approvals.partialRisk)).toBeOnTheScreen();
  });

  it('puts the riskiest row first', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [row(), risky] })])} />);
    const rows = screen.getAllByTestId(/^approval-/);
    expect(rows[0]).toHaveProp('testID', 'approval-risky');
  });

  it('says there are no approvals when the scan found none', async () => {
    await render(<ApprovalsView {...props([chain()])} />);
    expect(screen.getByText('No approvals')).toBeOnTheScreen();
    expect(screen.getByText('No contract can move your tokens right now.')).toBeOnTheScreen();
    expect(screen.getByText('0 approvals')).toBeOnTheScreen();
  });

  it('filters, and offers all approvals when a filter has none', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [row()] })])} />);
    await fireEvent.press(screen.getByText('Risky'));
    expect(screen.getByText('Nothing in this filter')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Show all approvals'));
    expect(screen.getByText('5 USDC · 3 days')).toBeOnTheScreen();
  });

  it('shows skeletons and the looking-for text on the first scan', async () => {
    await render(<ApprovalsView {...props([chain({ status: 'loading', updatedAtMs: null })])} />);
    expect(screen.getByText('Looking for approvals on Sepolia')).toBeOnTheScreen();
    expect(screen.queryByText('No approvals')).toBeNull();
  });

  it('shows the rows so far and the scanning footer while backfilling', async () => {
    await render(<ApprovalsView {...props([chain({ status: 'backfilling', rows: [row()] })])} />);
    expect(screen.getByText('Verified')).toBeOnTheScreen();
    expect(screen.getByText('Still scanning older activity. Showing 1 so far.')).toBeOnTheScreen();
  });

  it('keeps the cached list when offline, says when it was updated and disables revoke', async () => {
    const view = props([
      chain({ status: 'offline', cached: true, rows: [row()], updatedAtMs: now - 5 * 60_000 }),
    ]);
    await render(<ApprovalsView {...view} />);
    expect(screen.getByText('Updated 5 min ago')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('approval-' + row().key));
    expect(screen.getByText("You're offline. Revoking needs a connection.")).toBeOnTheScreen();
    expect(screen.getByTestId('approval-revoke')).toBeDisabled();
  });

  it('says so when offline with nothing cached', async () => {
    await render(
      <ApprovalsView
        {...props([chain({ status: 'offline', updatedAtMs: null, cached: false })])}
      />,
    );
    expect(screen.getByText("You're offline. Connect to see your approvals.")).toBeOnTheScreen();
  });

  it('keeps the list and warns of limited protection when the server is down', async () => {
    await render(
      <ApprovalsView
        {...props([
          chain({
            status: 'unavailable',
            cached: true,
            rows: [row()],
            updatedAtMs: now - 2 * 3600_000,
          }),
        ])}
      />,
    );
    expect(screen.getByText('Limited protection')).toBeOnTheScreen();
    expect(screen.getByText('Verified')).toBeOnTheScreen();
  });

  it('shows the retry error with no cache when the server is down', async () => {
    const onRetry = jest.fn();
    await render(
      <ApprovalsView
        {...props([chain({ status: 'unavailable', updatedAtMs: null })], { onRetry })}
      />,
    );
    expect(
      screen.getByText("Couldn't load approvals. Vigil's server didn't answer."),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledWith(11155111);
  });

  it('shows rows of the other networks when one failed, with a retry', async () => {
    const onRetry = jest.fn();
    const base = chain({ rows: [row()] });
    const failed = chain({
      chainId: 84532,
      name: 'Base Sepolia',
      status: 'unavailable',
      updatedAtMs: null,
    });
    await render(<ApprovalsView {...props([base, failed], { onRetry })} />);
    expect(screen.getByText("Couldn't load Base Sepolia.")).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('retry-84532'));
    expect(onRetry).toHaveBeenCalledWith(84532);
    expect(screen.getByText('Verified')).toBeOnTheScreen();
  });

  it('opens a detail sheet with the full address, the reasons and a revoke button', async () => {
    const onRevoke = jest.fn();
    await render(<ApprovalsView {...props([chain({ rows: [risky] })], { onRevoke })} />);
    await fireEvent.press(screen.getByTestId('approval-risky'));
    expect(screen.getByText(copy.reasons.spender_is_eoa.title)).toBeOnTheScreen();
    expect(screen.getByTestId('approval-address')).toBeOnTheScreen();
    await act(async () => {
      await fireEvent.press(screen.getByTestId('approval-revoke'));
    });
    expect(onRevoke).toHaveBeenCalledWith(risky);
  });

  it('explains a reason with the shared reason copy, and says so for one it does not know', async () => {
    const odd = row({
      key: 'odd',
      risk: { level: 'caution', badge: 'not_checked', reasons: ['spender_young', 'made_up'] },
    });
    await render(<ApprovalsView {...props([chain({ rows: [odd] })])} />);
    await fireEvent.press(screen.getByTestId('approval-odd'));
    expect(screen.getByText(copy.reasons.spender_young.title)).toBeOnTheScreen();
    expect(screen.getByText(copy.approvals.unknownReason)).toBeOnTheScreen();
  });

  it('opens the same sheet from the swipe action, never signing', async () => {
    const onRevoke = jest.fn();
    await render(<ApprovalsView {...props([chain({ rows: [row()] })], { onRevoke })} />);
    await fireEvent(screen.getByTestId('approval-' + row().key), 'accessibilityAction', {
      nativeEvent: { actionName: 'revoke' },
    });
    expect(onRevoke).not.toHaveBeenCalled();
    expect(screen.getByTestId('approval-revoke')).toBeOnTheScreen();
  });

  it('explains a badge in one line', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [row()] })])} />);
    await fireEvent.press(screen.getByTestId('approval-' + row().key));
    await fireEvent.press(screen.getByTestId('badge-help'));
    expect(screen.getAllByText(/doesn't mean it's safe/).length).toBeGreaterThan(0);
  });

  it('says the approval could not be confirmed and does not offer a revoke', async () => {
    await render(
      <ApprovalsView
        {...props([chain({ rows: [row({ confirmed: false, revocable: false, amount: null })] })])}
      />,
    );
    await fireEvent.press(screen.getByTestId('approval-' + row().key));
    expect(
      screen.getByText(
        "Vigil couldn't confirm this approval on the network, so it can't be revoked here yet. Try again in a moment.",
      ),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('approval-revoke')).toBeDisabled();
  });

  it('shows a row that is being revoked as busy, without a second revoke', async () => {
    const view = props([chain({ rows: [row()] })]);
    view.state.revoking = new Set([row().key]);
    await render(<ApprovalsView {...view} />);
    expect(screen.getByText('Revoking…', { exact: false })).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('approval-' + row().key));
    expect(screen.queryByTestId('approval-revoke')).toBeNull();
  });

  it('replaces revoke with the watch-only line', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [row()] })], { watchOnly: true })} />);
    await fireEvent.press(screen.getByTestId('approval-' + row().key));
    expect(screen.getByText('Watch-only account. Import its key to revoke.')).toBeOnTheScreen();
    expect(screen.queryByTestId('approval-revoke')).toBeNull();
  });

  it('keeps a failed revoke on screen as a banner until it is dismissed', async () => {
    const onDismissNotice = jest.fn();
    const view = props([chain({ rows: [row()] })], { onDismissNotice });
    view.state.notice = { kind: 'revoke-failed' };
    await render(<ApprovalsView {...view} />);
    expect(screen.getByTestId('approvals-notice')).toBeOnTheScreen();
    expect(
      screen.getByText("The revoke didn't go through. The approval is still active. Try again."),
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('toast')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismissNotice).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['revoke-offline', "You're offline. Revoking needs a connection."],
    ['short-of-fee', 'You need 0.00042 ETH more on Sepolia to pay the network fee.'],
  ] as const)('shows %s as a banner, not a toast', async (kind, text) => {
    const view = props([chain({ rows: [row()] })]);
    view.state.notice =
      kind === 'short-of-fee'
        ? { kind, chainId: 11155111, shortfall: 420_000_000_000_000n }
        : { kind };
    await render(<ApprovalsView {...view} />);
    expect(within(screen.getByTestId('approvals-notice')).getByText(text)).toBeOnTheScreen();
    expect(screen.queryByTestId('toast')).toBeNull();
  });

  it('describes the pill with the risky count and the tone as a value', async () => {
    await render(
      <ApprovalsView
        {...props([
          chain({
            rows: [
              row(),
              row({
                key: 'x',
                risk: { level: 'red', badge: 'reported', reasons: ['phishing_address'] },
              }),
            ],
          }),
        ])}
      />,
    );
    const pill = screen.getByTestId('guard-pill');
    expect(pill).toHaveProp('accessibilityLabel', '2 approvals, 1 risky');
    expect(pill).toHaveProp('accessibilityValue', { text: 'Danger' });
  });

  it('gives the empty filter and the failed states a body, not just a title', async () => {
    const first = await render(<ApprovalsView {...props([chain({ rows: [row()] })])} />);
    await fireEvent.press(screen.getByText('Risky'));
    expect(screen.getByText(copy.approvals.filterEmptyBody)).toBeOnTheScreen();
    await first.unmount();
    const second = await render(
      <ApprovalsView
        {...props([chain({ status: 'offline', updatedAtMs: null, cached: false })])}
      />,
    );
    expect(screen.getByText(copy.approvals.offlineEmptyBody)).toBeOnTheScreen();
    await second.unmount();
    await render(
      <ApprovalsView {...props([chain({ status: 'unavailable', updatedAtMs: null })])} />,
    );
    expect(screen.getByText(copy.approvals.backendDownBody)).toBeOnTheScreen();
  });

  it('announces what a revoke did and the exact fee shortfall', async () => {
    const view = props([chain({ rows: [row()] })]);
    view.state.notice = {
      kind: 'short-of-fee',
      chainId: 11155111,
      shortfall: 420_000_000_000_000n,
    };
    await render(<ApprovalsView {...view} />);
    expect(
      screen.getByText('You need 0.00042 ETH more on Sepolia to pay the network fee.'),
    ).toBeOnTheScreen();
  });

  it('toasts a finished revoke with the spender and token', async () => {
    const view = props([chain()]);
    view.state.notice = {
      kind: 'revoked',
      spender: '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E',
      symbol: 'USDC',
    };
    await render(<ApprovalsView {...view} />);
    expect(
      screen.getByText('Revoked. 0x3bFA…e48E can no longer move your USDC.'),
    ).toBeOnTheScreen();
  });

  it('says on a Permit2 approval that revoking also cancels permits already signed', async () => {
    const permit = row({ key: '11155111|permit2|usdc|router|', standard: 'permit2' });
    await render(<ApprovalsView {...props([chain({ rows: [permit] })])} />);
    await fireEvent.press(screen.getByTestId('approval-' + permit.key));
    expect(screen.getByText(copy.approvals.permitNote)).toBeOnTheScreen();
  });

  it('says nothing about permits on other approvals', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [row()] })])} />);
    await fireEvent.press(screen.getByTestId('approval-' + row().key));
    expect(screen.queryByText(copy.approvals.permitNote)).toBeNull();
  });

  it('tells the owner when permits they signed could not be cancelled', async () => {
    const view = props([chain()]);
    view.state.notice = {
      kind: 'revoked',
      spender: '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E',
      symbol: 'USDC',
      permits: 'not-cancelled',
    };
    await render(<ApprovalsView {...view} />);
    expect(
      screen.getByText(copy.approvals.revokedPermitsLeft('0x3bFA…e48E', 'USDC')),
    ).toBeOnTheScreen();
  });

  it('says the signed permits stopped working when they were cancelled', async () => {
    const view = props([chain()]);
    view.state.notice = {
      kind: 'revoked',
      spender: '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E',
      symbol: 'USDC',
      permits: 'cancelled',
    };
    await render(<ApprovalsView {...view} />);
    expect(
      screen.getByText(copy.approvals.revokedPermitsEnded('0x3bFA…e48E', 'USDC')),
    ).toBeOnTheScreen();
  });
});
