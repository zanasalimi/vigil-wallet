import { Platform } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { walletCopy } from '../copy/wallets';

import type { ApprovalsState, ChainView } from '../approvals/controller';
import { permit2 } from '../approvals/confirm';
import { registrySpenderNames, setSpenderNames } from '../approvals/spenderName';
import type { Alert } from '../alerts/types';
import { kitSpenderNames } from '../dev/kitSpenderNames';
import { spenders } from '../dev/kitScenario';
import type { ApprovalRow } from '../approvals/rows';
import { approvalsCopy } from '../copy/approvals';
import { protectionCopy } from '../copy/protection';
import { theme } from '../theme';
import { componentCopy } from '../copy/components';
import { copy } from '../copy/copy';
import { formatUpdated } from '../time/time';

// A pull is a gesture the test renderer cannot make; the stub hands the refresh to a button.
// The dot grid runs a frame loop that spins forever under fake timers, so it is stood in for.
jest.mock('../components/DotMatrix', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { DotMatrix: () => <View /> };
});

jest.mock('../components/PullToRefresh', () => {
  const react = jest.requireActual<typeof import('react')>('react');
  const native = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    PullToRefresh: ({
      onRefresh,
      children,
    }: {
      onRefresh: () => void;
      children: import('react').ReactNode;
    }) =>
      react.createElement(
        native.View,
        null,
        react.createElement(native.Pressable, { testID: 'pull-refresh', onPress: onRefresh }),
        children,
      ),
  };
});
import { ApprovalsView, type ApprovalsViewProps } from './ApprovalsView';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const now = 1_800_000_000_000;
const day = 86_400_000;
const spender = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';

function row(overrides: Partial<ApprovalRow> = {}): ApprovalRow {
  return {
    key: '11155111|erc20|usdc|router|',
    chainId: 11155111,
    token: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
    spender,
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
    refreshing: false,
    onRefresh: jest.fn(),
    ...overrides,
  };
}

const risky = row({
  key: 'risky',
  spender: '0x7a9F000000000000000000000000000000002cE0',
  risk: { level: 'red', badge: 'not_a_contract', reasons: ['spender_is_eoa'] },
  amount: 2n ** 256n - 1n,
});

afterEach(() => {
  jest.useRealTimers();
});

const hiddenToo = { includeHiddenElements: true } as const;

describe('ApprovalsView list', () => {
  it('lists each approval with its amount, age and badge word', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [row(), risky] })])} />);
    expect(screen.getByText('Verified')).toBeOnTheScreen();
    expect(screen.getByText('Not a contract')).toBeOnTheScreen();
    expect(screen.getByText('5 USDC · 3 days')).toBeOnTheScreen();
    expect(screen.getByText('Unlimited USDC · 3 days')).toBeOnTheScreen();
    expect(screen.getByText('Watching 2 approvals')).toBeOnTheScreen();
  });

  it('says Unlimited in the line under the name, as the kit does, and not as a second column', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [risky] })])} />);
    const card = within(screen.getByTestId('approval-risky'));
    expect(card.getByText('Unlimited USDC · 3 days')).toBeOnTheScreen();
    expect(card.queryByText(approvalsCopy.unlimited)).toBeNull();
  });

  it('shows the short address as the name of a spender nothing vouches for', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [row()] })])} />);
    expect(screen.getByText('0x3bFA…e48E')).toBeOnTheScreen();
    expect(screen.queryByText('An app')).toBeNull();
  });

  it('names only what the app itself knows, such as Permit2', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [row({ spender: permit2 })] })])} />);
    expect(screen.getByText('Permit2')).toBeOnTheScreen();
    expect(screen.queryByText('0x000000000022D473030F116dDEE9F6B43aC78BA3')).toBeNull();
  });

  it('says one approval in the singular', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [row()] })])} />);
    expect(screen.getByText('Watching 1 approval')).toBeOnTheScreen();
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
    const rows = screen.getAllByTestId(/^approval-(?!progress)/);
    expect(rows[0]).toHaveProp('testID', 'approval-risky');
  });

  it('filters, and offers all approvals when a filter has none', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [row()] })])} />);
    await fireEvent.press(screen.getByText('Risky'));
    expect(screen.getByText('Nothing in this filter')).toBeOnTheScreen();
    expect(screen.getByText(copy.approvals.filterEmptyBody)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Show all approvals'));
    expect(screen.getByText('5 USDC · 3 days')).toBeOnTheScreen();
  });

  it('shows the rows so far and the scanning footer while backfilling', async () => {
    await render(<ApprovalsView {...props([chain({ status: 'backfilling', rows: [row()] })])} />);
    expect(screen.getByText('Verified')).toBeOnTheScreen();
    expect(screen.getByText('Still scanning older activity. Showing 1 so far.')).toBeOnTheScreen();
  });

  it('offers the network filter only with more than one network, and filters by it', async () => {
    const other = chain({ chainId: 84532, name: 'Base Sepolia', rows: [risky] });
    const first = await render(<ApprovalsView {...props([chain({ rows: [row()] })])} />);
    expect(screen.queryByLabelText(approvalsCopy.filter.label)).toBeNull();
    await first.unmount();
    await render(<ApprovalsView {...props([chain({ rows: [row()] }), other])} />);
    await fireEvent.press(screen.getByLabelText(approvalsCopy.filter.label));
    await fireEvent.press(screen.getByLabelText('Base Sepolia'));
    expect(screen.queryByText('0x3bFA…e48E · 5 USDC · 3 days')).toBeNull();
    expect(screen.getByText('Not a contract')).toBeOnTheScreen();
  });

  it('refreshes on pull', async () => {
    const onRefresh = jest.fn();
    await render(<ApprovalsView {...props([chain({ rows: [row()] })], { onRefresh })} />);
    await fireEvent.press(screen.getByTestId('pull-refresh'));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('renders the same words in the same order for any install', async () => {
    const words = () =>
      screen.queryAllByText(/.+/).map((node) => String(node.props['children'] as unknown));
    const first = await render(<ApprovalsView {...props([chain({ rows: [row(), risky] })])} />);
    const one = words();
    await first.unmount();
    await render(<ApprovalsView {...props([chain({ rows: [row(), risky] })])} />);
    expect(words()).toEqual(one);
    expect(words().join(' ')).not.toMatch(/decoy|duress|demo|fake/i);
  });
});

describe('ApprovalsView wallet and waiting', () => {
  it('names the wallet under the title with a chip that takes no press', async () => {
    await render(
      <ApprovalsView
        {...props([chain({ rows: [row()] })], {
          wallet: { name: 'Main', address: spender, kind: 'derived' },
        })}
      />,
    );
    expect(screen.getByTestId('wallet-title-chip')).toBeOnTheScreen();
    expect(screen.getByLabelText('Main')).toBeOnTheScreen();
  });

  it('holds the scanning footer back until a first result is on the screen', async () => {
    await render(<ApprovalsView {...props([chain({ status: 'backfilling', rows: [] })])} />);
    expect(screen.queryByTestId('approvals-scanning')).toBeNull();
  });

  it('changes Checking to Cannot check once the wait has run out', async () => {
    jest.useFakeTimers();
    await render(<ApprovalsView {...props([chain({ status: 'loading', updatedAtMs: null })])} />);
    expect(screen.getByTestId('approvals-pill')).toHaveTextContent(protectionCopy.pill.checking);
    await act(() => {
      jest.advanceTimersByTime(30_100);
    });
    expect(screen.getByText(approvalsCopy.pill.cantCheck)).toBeOnTheScreen();
    expect(screen.queryByText(approvalsCopy.pill.watchingNone)).toBeNull();
  });

  it('stays on Checking while a first scan is still bringing in pages', async () => {
    jest.useFakeTimers();
    await render(
      <ApprovalsView {...props([chain({ status: 'backfilling', rows: [], updatedAtMs: null })])} />,
    );
    await act(() => {
      jest.advanceTimersByTime(60_000);
    });
    expect(screen.getByTestId('approvals-pill')).toHaveTextContent(protectionCopy.pill.checking);
    expect(screen.queryByText(approvalsCopy.pill.cantCheck)).toBeNull();
  });

  it('never reads Watching while one network has rows and another is still being read', async () => {
    await render(
      <ApprovalsView
        {...props([
          chain({ rows: [row()] }),
          chain({ chainId: 1, name: 'Ethereum', status: 'backfilling', rows: [] }),
        ])}
      />,
    );
    expect(screen.getByTestId('approvals-pill')).toHaveTextContent(protectionCopy.pill.checking);
    expect(screen.queryByText(/^Watching/)).toBeNull();
  });

  it('says Watching only once every network is ready', async () => {
    await render(
      <ApprovalsView
        {...props([chain({ rows: [row()] }), chain({ chainId: 1, name: 'Ethereum', rows: [] })])}
      />,
    );
    expect(screen.getByTestId('approvals-pill')).toHaveTextContent('Watching 1 approval');
  });

  it('draws each loading card with a logo, two lines and a badge', async () => {
    await render(<ApprovalsView {...props([chain({ status: 'loading', updatedAtMs: null })])} />);
    expect(screen.getAllByTestId('approval-skeleton')).toHaveLength(3);
    expect(screen.getAllByTestId('approval-skeleton-badge')).toHaveLength(3);
  });
});

describe('ApprovalsView first open', () => {
  it('has no explainer line, as the kit has none', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [row()] })])} />);
    expect(screen.queryByTestId('approvals-explainer')).toBeNull();
  });
});

describe('ApprovalsView empty, loading and error', () => {
  it('says there are no approvals yet when the scan found none', async () => {
    await render(<ApprovalsView {...props([chain()])} />);
    expect(screen.getByText(approvalsCopy.empty.title)).toBeOnTheScreen();
    expect(screen.getByText(approvalsCopy.empty.body)).toBeOnTheScreen();
    expect(screen.getByText(approvalsCopy.pill.watchingNone)).toBeOnTheScreen();
  });

  it('says no approval is unlimited, not "No approvals yet", when that filter has nothing and neither does the wallet', async () => {
    await render(<ApprovalsView {...props([chain()])} />);
    await fireEvent.press(screen.getByText('Unlimited'));
    expect(screen.getByText(approvalsCopy.filterEmpty.unlimited.title)).toBeOnTheScreen();
    expect(screen.queryByText(approvalsCopy.empty.title)).toBeNull();
  });

  it('says the phone is offline, not only that networks were not checked', async () => {
    await render(
      <ApprovalsView
        {...props([
          chain({ rows: [row()] }),
          chain({
            chainId: 1,
            name: 'Ethereum',
            status: 'offline',
            updatedAtMs: null,
            cached: false,
          }),
        ])}
      />,
    );
    expect(screen.getByText(approvalsCopy.partialOffline.title)).toBeOnTheScreen();
    expect(screen.getByText(approvalsCopy.partialOffline.body('Ethereum'))).toBeOnTheScreen();
    expect(screen.queryByText(approvalsCopy.partial.title)).toBeNull();
  });

  it('shows skeletons, then Getting your approvals at 2 s and Try again at 10 s', async () => {
    jest.useFakeTimers();
    const onRetry = jest.fn();
    await render(
      <ApprovalsView {...props([chain({ status: 'loading', updatedAtMs: null })], { onRetry })} />,
    );
    expect(screen.queryByText(/Looking for approvals/)).toBeNull();
    expect(screen.getByTestId('approvals-pill')).toHaveTextContent(protectionCopy.pill.checking);
    expect(screen.queryByText(approvalsCopy.empty.title)).toBeNull();
    expect(screen.queryByText(approvalsCopy.loadingWords)).toBeNull();
    await act(() => {
      jest.advanceTimersByTime(2100);
    });
    expect(screen.getByText(approvalsCopy.loadingWords)).toBeOnTheScreen();
    expect(screen.getByTestId('approvals-progress-mark')).toBeOnTheScreen();
    expect(screen.queryByText(approvalsCopy.tryAgain)).toBeNull();
    await act(() => {
      jest.advanceTimersByTime(8000);
    });
    expect(screen.getByText(approvalsCopy.slowStuck)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: approvalsCopy.tryAgain })).toHaveStyle({
      backgroundColor: theme.color.action.secondary,
    });
    await fireEvent.press(screen.getByText(approvalsCopy.tryAgain));
    expect(onRetry).toHaveBeenCalledWith(11155111);
  });

  it('keeps the stuck words and Try again past 30 s instead of bare skeletons', async () => {
    jest.useFakeTimers();
    const onRetry = jest.fn();
    await render(
      <ApprovalsView {...props([chain({ status: 'loading', updatedAtMs: null })], { onRetry })} />,
    );
    await act(() => {
      jest.advanceTimersByTime(31_000);
    });
    expect(screen.getByText(approvalsCopy.slowStuck)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(approvalsCopy.tryAgain));
    expect(onRetry).toHaveBeenCalledWith(11155111);
    await act(() => {
      jest.advanceTimersByTime(31_000);
    });
    expect(screen.getByText(approvalsCopy.slowStuck)).toBeOnTheScreen();
    expect(screen.getByText(approvalsCopy.tryAgain)).toBeOnTheScreen();
    // Two passes through the 30 s ladder render many frames, which is slow on a loaded runner.
  }, 20_000);

  it('also words a first backfill that has shown no rows yet', async () => {
    jest.useFakeTimers();
    await render(<ApprovalsView {...props([chain({ status: 'backfilling', rows: [] })])} />);
    await act(() => {
      jest.advanceTimersByTime(11_000);
    });
    expect(screen.getByText(approvalsCopy.slowStuck)).toBeOnTheScreen();
  });

  it('says so when offline with nothing cached', async () => {
    await render(
      <ApprovalsView
        {...props([chain({ status: 'offline', updatedAtMs: null, cached: false })])}
      />,
    );
    expect(screen.getByText("You're offline. Connect to see your approvals.")).toBeOnTheScreen();
    expect(screen.getByText(copy.approvals.offlineEmptyBody)).toBeOnTheScreen();
  });

  it('shows one calm card with one Try again when the server is down, whatever the networks', async () => {
    const onRetry = jest.fn();
    const networks = [
      chain({ status: 'unavailable', updatedAtMs: null }),
      chain({ chainId: 84532, name: 'Base Sepolia', status: 'unavailable', updatedAtMs: null }),
      chain({
        chainId: 421614,
        name: 'Arbitrum Sepolia',
        status: 'unavailable',
        updatedAtMs: null,
      }),
    ];
    await render(<ApprovalsView {...props(networks, { onRetry })} />);
    expect(screen.getAllByText(approvalsCopy.couldntCheck.title)).toHaveLength(1);
    expect(screen.getByText(approvalsCopy.couldntCheck.body)).toBeOnTheScreen();
    expect(screen.queryByText(/Couldn't load/)).toBeNull();
    expect(screen.queryByText(approvalsCopy.empty.title)).toBeNull();
    expect(screen.getAllByText(approvalsCopy.tryAgain)).toHaveLength(1);
    await fireEvent.press(screen.getByText(approvalsCopy.tryAgain));
    expect((onRetry.mock.calls as [number][]).map(([id]) => id)).toEqual([11155111, 84532, 421614]);
  });

  it('never claims to watch what it could not read, and keeps the card neutral grey', async () => {
    await render(
      <ApprovalsView {...props([chain({ status: 'unavailable', updatedAtMs: null })])} />,
    );
    expect(screen.getByTestId('approvals-pill')).toHaveTextContent('Limited protection');
    expect(screen.queryByText('Watching your approvals')).toBeNull();
    expect(screen.getByTestId('approvals-failed')).toHaveStyle({
      backgroundColor: theme.color.background['surface-1'],
    });
  });

  it('shows one skeleton group, not one per network, while several load', async () => {
    const networks = [
      chain({ status: 'loading', updatedAtMs: null }),
      chain({ chainId: 84532, name: 'Base Sepolia', status: 'loading', updatedAtMs: null }),
    ];
    await render(<ApprovalsView {...props(networks)} />);
    expect(screen.getAllByTestId('approvals-loading')).toHaveLength(1);
    expect(screen.queryByText(/Looking for approvals/)).toBeNull();
  });

  it('shows rows of the other networks with one banner and one retry when some failed', async () => {
    const onRetry = jest.fn();
    const base = chain({ rows: [row()] });
    const failed = [
      chain({ chainId: 84532, name: 'Base Sepolia', status: 'unavailable', updatedAtMs: null }),
      chain({ chainId: 421614, name: 'Arbitrum Sepolia', status: 'offline', updatedAtMs: null }),
    ];
    await render(<ApprovalsView {...props([base, ...failed], { onRetry })} />);
    expect(screen.getByText(approvalsCopy.partial.title)).toBeOnTheScreen();
    expect(
      screen.getByText(approvalsCopy.partial.body('Base Sepolia and Arbitrum Sepolia')),
    ).toBeOnTheScreen();
    expect(screen.getByText('Verified')).toBeOnTheScreen();
    expect(screen.queryByText(approvalsCopy.empty.title)).toBeNull();
    await fireEvent.press(screen.getByText(approvalsCopy.tryAgain));
    expect((onRetry.mock.calls as [number][]).map(([id]) => id)).toEqual([84532, 421614]);
  });

  it('merges older cached data and a failed network into one banner with one retry', async () => {
    const onRetry = jest.fn();
    const cached = chain({
      status: 'unavailable',
      cached: true,
      rows: [row()],
      updatedAtMs: now - 2 * 3600_000,
    });
    const failed = chain({
      chainId: 84532,
      name: 'Base Sepolia',
      status: 'unavailable',
      updatedAtMs: null,
    });
    await render(<ApprovalsView {...props([cached, failed], { onRetry })} />);
    expect(screen.getAllByText(approvalsCopy.tryAgain)).toHaveLength(1);
    expect(screen.queryByText(approvalsCopy.staleTitle)).toBeNull();
    expect(screen.getByText(approvalsCopy.partial.title)).toBeOnTheScreen();
    expect(
      screen.getByText(/^Couldn't check Base Sepolia\. Sepolia shows what we saw /),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(approvalsCopy.tryAgain));
    expect((onRetry.mock.calls as [number][]).map(([id]) => id)).toEqual([84532, 11155111]);
  });

  it('never says there are no approvals when a network could not be checked', async () => {
    const networks = [
      chain(),
      chain({ chainId: 84532, name: 'Base Sepolia', status: 'unavailable', updatedAtMs: null }),
    ];
    await render(<ApprovalsView {...props(networks)} />);
    expect(screen.queryByText(approvalsCopy.empty.title)).toBeNull();
    expect(screen.getByText(approvalsCopy.partial.title)).toBeOnTheScreen();
    expect(screen.getByText('Limited protection')).toBeOnTheScreen();
  });
});

describe('ApprovalsView with a network that could not be checked', () => {
  const unchecked = () => [
    chain(),
    chain({ chainId: 84532, name: 'Base Sepolia', status: 'unavailable', updatedAtMs: null }),
  ];

  it('fills the body when the checked networks have nothing, without claiming a clear all', async () => {
    await render(<ApprovalsView {...props(unchecked())} />);
    expect(screen.getByTestId('approvals-partial-empty')).toBeOnTheScreen();
    expect(screen.getByText(approvalsCopy.partialEmpty.title)).toBeOnTheScreen();
    expect(screen.getByText(approvalsCopy.partialEmpty.body)).toBeOnTheScreen();
    expect(screen.queryByText(approvalsCopy.empty.title)).toBeNull();
  });

  it('offers one way to try again, on the banner, not a second one in the empty body', async () => {
    await render(<ApprovalsView {...props(unchecked())} />);
    expect(screen.getAllByText('Try again')).toHaveLength(1);
    expect(screen.getByText(approvalsCopy.partialEmpty.body)).not.toHaveTextContent(/try again/i);
  });

  it('does not show the partial empty state when there are approvals to list', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [row()] }), ...unchecked().slice(1)])} />);
    expect(screen.queryByTestId('approvals-partial-empty')).toBeNull();
  });

  it('is never blank when older data is empty and another network is still scanning', async () => {
    const older: Partial<ChainView> = {
      status: 'unavailable',
      cached: true,
      rows: [],
      updatedAtMs: now - 180_000,
    };
    await render(
      <ApprovalsView
        {...props([
          chain(older),
          chain({ ...older, chainId: 1, name: 'Ethereum', status: 'backfilling', cached: false }),
        ])}
      />,
    );
    expect(screen.getByTestId('approvals-loading')).toBeOnTheScreen();
    expect(screen.queryByText(approvalsCopy.staleTitle)).toBeNull();
    expect(screen.queryByTestId('approvals-empty')).toBeNull();
    expect(screen.getByTestId('approvals-pill')).toHaveTextContent(protectionCopy.pill.checking);
  });

  it('shows one final state: older data with nothing listed is a partial empty, not an all clear', async () => {
    await render(
      <ApprovalsView
        {...props([
          chain({ status: 'unavailable', cached: true, rows: [], updatedAtMs: now - 180_000 }),
        ])}
      />,
    );
    expect(screen.getByTestId('approvals-partial-empty')).toBeOnTheScreen();
    expect(screen.getByText(approvalsCopy.staleTitle)).toBeOnTheScreen();
    expect(screen.queryByTestId('approvals-empty')).toBeNull();
    expect(screen.queryByTestId('approvals-loading')).toBeNull();
  });

  it('hides final banners while another network is still loading', async () => {
    await render(
      <ApprovalsView
        {...props([
          chain({ status: 'unavailable', cached: true, rows: [] }),
          chain({ chainId: 1, name: 'Ethereum', status: 'loading', updatedAtMs: null }),
        ])}
      />,
    );
    expect(screen.getByTestId('approvals-loading')).toBeOnTheScreen();
    expect(screen.queryByText(approvalsCopy.staleTitle)).toBeNull();
    expect(screen.queryByTestId('approvals-partial-empty')).toBeNull();
  });

  it('never reads Watching while older data is on screen, in either order of arrival', async () => {
    const older = chain({
      status: 'unavailable',
      cached: true,
      rows: [row()],
      updatedAtMs: now - 2 * 3600_000,
    });
    await render(<ApprovalsView {...props([older])} />);
    expect(screen.getByText(approvalsCopy.staleTitle)).toBeOnTheScreen();
    expect(screen.getByTestId('approvals-pill')).toHaveTextContent('Limited protection');
    expect(screen.queryByText(/^Watching/)).toBeNull();
  });
});

describe('ApprovalsView offline and stale', () => {
  const offlineView = () =>
    props([
      chain({ status: 'offline', cached: true, rows: [row()], updatedAtMs: now - 5 * 60_000 }),
    ]);

  it('keeps the cached list and says when it was seen, with how to refresh', async () => {
    await render(<ApprovalsView {...offlineView()} />);
    expect(screen.getByText(approvalsCopy.stale('5 min ago'))).toBeOnTheScreen();
    expect(screen.getByText('Verified')).toBeOnTheScreen();
  });

  it('says the same when the server is down but the list is cached', async () => {
    const seen = now - 2 * 3600_000;
    await render(
      <ApprovalsView
        {...props([
          chain({ status: 'unavailable', cached: true, rows: [row()], updatedAtMs: seen }),
        ])}
      />,
    );
    expect(screen.getByText(approvalsCopy.stale(formatUpdated(seen, now)))).toBeOnTheScreen();
  });

  it('turns the swipe off and disables Revoke with the reason in text', async () => {
    await render(<ApprovalsView {...offlineView()} />);
    expect(screen.getByTestId('approval-' + row().key)).not.toHaveProp('accessibilityActions');
    await fireEvent.press(screen.getByTestId('approval-' + row().key));
    expect(screen.getByTestId('approval-offline')).toHaveTextContent(approvalsCopy.offlineReason);
    expect(screen.getByTestId('approval-revoke')).toBeDisabled();
  });
});

describe('ApprovalsView revoke', () => {
  it('opens a detail with the full address, the reasons and a visible Revoke button', async () => {
    const onRevoke = jest.fn();
    await render(<ApprovalsView {...props([chain({ rows: [risky] })], { onRevoke })} />);
    await fireEvent.press(screen.getByTestId('approval-risky'));
    expect(screen.getByText(copy.reasons.spender_is_eoa.title)).toBeOnTheScreen();
    expect(screen.getByTestId('approval-address')).toBeOnTheScreen();
    expect(screen.getByText(approvalsCopy.detail.appAddress)).toBeOnTheScreen();
    await act(async () => {
      await fireEvent.press(screen.getByTestId('approval-revoke'));
    });
    expect(onRevoke).toHaveBeenCalledWith(risky);
  });

  it('offers Revoke as an accessibility action that opens the same detail, never signing', async () => {
    const onRevoke = jest.fn();
    await render(<ApprovalsView {...props([chain({ rows: [row()] })], { onRevoke })} />);
    await fireEvent(screen.getByTestId('approval-' + row().key), 'accessibilityAction', {
      nativeEvent: { actionName: 'revoke' },
    });
    expect(onRevoke).not.toHaveBeenCalled();
    expect(screen.getByTestId('approval-revoke')).toBeOnTheScreen();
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

  it('replaces revoke with the watch-only line and offers no Revoke all', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [row()] })], { watchOnly: true })} />);
    expect(screen.queryByTestId('approvals-revoke-all')).toBeNull();
    await fireEvent.press(screen.getByTestId('approval-' + row().key));
    expect(screen.getByText('Watch-only account. Import its key to revoke.')).toBeOnTheScreen();
    expect(screen.queryByTestId('approval-revoke')).toBeNull();
  });

  it('says a watched wallet is read only and keeps the list', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [row()] })], { watchOnly: true })} />);
    expect(screen.getByTestId('approvals-watch-banner')).toBeOnTheScreen();
    expect(screen.getByText(walletCopy.approvalsWatch.message)).toBeOnTheScreen();
    expect(screen.getByTestId('approval-' + row().key)).toBeOnTheScreen();
  });

  it('shows no watch banner for a wallet that signs', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [row()] })])} />);
    expect(screen.queryByTestId('approvals-watch-banner')).toBeNull();
    expect(screen.queryByTestId('approvals-wallet-chip')).toBeNull();
  });

  it('shows a row being revoked with a spinner, and no second revoke', async () => {
    const view = props([chain({ rows: [row()] })]);
    view.state.revoking = new Set([row().key]);
    await render(<ApprovalsView {...view} />);
    expect(screen.getByText(approvalsCopy.revoking, { exact: false })).toBeOnTheScreen();
    expect(
      within(screen.getByTestId('approval-' + row().key)).getByTestId(/^spinner/, {
        includeHiddenElements: true,
      }),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('approval-' + row().key));
    expect(screen.queryByTestId('approval-revoke')).toBeNull();
  });

  it('climbs the wait on that row: Removing access at 2 s, Keep waiting at 10 s', async () => {
    jest.useFakeTimers();
    const view = props([chain({ rows: [row()] })]);
    view.state.revoking = new Set([row().key]);
    await render(<ApprovalsView {...view} />);
    await act(() => {
      jest.advanceTimersByTime(2100);
    });
    expect(screen.getByText(approvalsCopy.removing)).toBeOnTheScreen();
    await act(() => {
      jest.advanceTimersByTime(8000);
    });
    expect(screen.getByText(componentCopy.slowOp.stuck)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(approvalsCopy.keepWaiting));
    expect(screen.queryByText(componentCopy.slowOp.stuck)).toBeNull();
  });

  it('names the app in the error after a failed revoke, until it is dismissed', async () => {
    const onDismissNotice = jest.fn();
    const view = props([chain({ rows: [row()] })], { onDismissNotice });
    const { rerender } = await render(<ApprovalsView {...view} />);
    await fireEvent.press(screen.getByTestId('approval-' + row().key));
    await act(async () => {
      await fireEvent.press(screen.getByTestId('approval-revoke'));
    });
    await rerender(
      <ApprovalsView {...view} state={{ ...view.state, notice: { kind: 'revoke-failed' } }} />,
    );
    expect(screen.getByTestId('approvals-notice')).toBeOnTheScreen();
    expect(screen.getByText(approvalsCopy.revokeError('0x3bFA…e48E'))).toBeOnTheScreen();
    expect(screen.queryByTestId('toast')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismissNotice).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['revoke-offline', approvalsCopy.offlineReason],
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

  it('toasts a finished revoke on iPhone as the kit capsule: caption, app and token, Safe', async () => {
    Platform.OS = 'ios';
    const view = props([chain()]);
    view.state.notice = { kind: 'revoked', spender, symbol: 'USDC' };
    await render(<ApprovalsView {...view} />);
    expect(screen.getByText('0x3bFA…e48E · USDC')).toBeOnTheScreen();
    expect(screen.getByText(approvalsCopy.revokedCaption)).toBeOnTheScreen();
    expect(screen.getByText(approvalsCopy.revokedSafe)).toBeOnTheScreen();
    expect(screen.getByTestId('toast-logo')).toBeOnTheScreen();
  });

  it('keeps the whole sentence in the Android snackbar', async () => {
    Platform.OS = 'android';
    const view = props([chain()]);
    view.state.notice = { kind: 'revoked', spender, symbol: 'USDC' };
    await render(<ApprovalsView {...view} />);
    expect(
      screen.getByText('Revoked. 0x3bFA…e48E can no longer move your USDC.'),
    ).toBeOnTheScreen();
    Platform.OS = 'ios';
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

  it.each([
    ['not-cancelled', copy.approvals.revokedPermitsLeft('0x3bFA…e48E', 'USDC')],
    ['cancelled', copy.approvals.revokedPermitsEnded('0x3bFA…e48E', 'USDC')],
  ] as const)('tells the owner about permits that were %s', async (permits, text) => {
    const view = props([chain()]);
    view.state.notice = { kind: 'revoked', spender, symbol: 'USDC', permits };
    await render(<ApprovalsView {...view} />);
    expect(screen.getByText(text)).toBeOnTheScreen();
  });
});

describe('ApprovalsView extras the kit does not have', () => {
  it('shows neither a Revoke all button nor a Revoked history under the list', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [row(), risky] })])} />);
    expect(screen.queryByTestId('approvals-revoke-all')).toBeNull();
    expect(screen.queryByTestId('approvals-revoked')).toBeNull();
  });
});

describe('ApprovalsView row variants', () => {
  const unlimited = 2n ** 256n - 1n;
  const verified = row({
    key: 'uniswap',
    spender: spenders.uniswap,
    symbol: 'WETH',
    decimals: 18,
    amount: 5n * 10n ** 17n,
  });
  const caution = row({
    key: 'pendle',
    spender: spenders.pendle,
    symbol: 'USDT',
    amount: unlimited,
    risk: { level: 'caution', badge: 'unverified', reasons: [] },
  });
  const hacked = row({
    key: 'fastbridge',
    spender: spenders.fastBridge,
    amount: unlimited,
    approvedAtMs: now - 41 * day,
    risk: { level: 'red', badge: 'hacked', reasons: ['hack_flag_red'] },
  });
  const unknown = row({
    key: 'unknown',
    spender: '0x7a9F5b1C3e8D2a406F7b9C1d3E5f70a802cE02cE',
    symbol: 'DAI',
    decimals: 18,
    amount: 500n * 10n ** 18n,
    approvedAtMs: now - 120 * day,
    risk: { level: 'caution', badge: 'old', reasons: [] },
  });

  afterEach(() => {
    setSpenderNames(registrySpenderNames);
  });

  it('shows a verified app by name, with its amount and age and no flag on the logo', async () => {
    setSpenderNames(kitSpenderNames);
    await render(<ApprovalsView {...props([chain({ rows: [verified] })])} />);
    const card = within(screen.getByTestId('approval-uniswap'));
    expect(card.getByText('Uniswap')).toBeOnTheScreen();
    expect(card.getByText('0.5 WETH · 3 days')).toBeOnTheScreen();
    expect(card.getByText('Verified')).toBeOnTheScreen();
    expect(card.queryByTestId('approval-flag', hiddenToo)).toBeNull();
  });

  it('flags an unlimited grant to an unverified app with a warning dot and the word', async () => {
    setSpenderNames(kitSpenderNames);
    await render(<ApprovalsView {...props([chain({ rows: [caution] })])} />);
    const card = within(screen.getByTestId('approval-pendle'));
    expect(card.getByText('Pendle')).toBeOnTheScreen();
    expect(card.getByText('Unlimited USDT · 3 days')).toBeOnTheScreen();
    expect(card.getByText('Unverified')).toBeOnTheScreen();
    expect(card.getByTestId('approval-flag', hiddenToo)).toBeOnTheScreen();
  });

  it('marks a hacked app with the danger dot and keeps the amount in the sub-line', async () => {
    setSpenderNames(kitSpenderNames);
    await render(<ApprovalsView {...props([chain({ rows: [hacked] })])} />);
    const card = within(screen.getByTestId('approval-fastbridge'));
    expect(card.getByText('FastBridge')).toBeOnTheScreen();
    expect(card.getByText('Unlimited USDC · 41 days')).toBeOnTheScreen();
    expect(card.getByText('Hacked')).toBeOnTheScreen();
    expect(card.getByTestId('approval-flag', hiddenToo)).toBeOnTheScreen();
  });

  it('shows the short address for an app nothing vouches for, and no dot for an old grant', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [unknown] })])} />);
    const card = within(screen.getByTestId('approval-unknown'));
    expect(card.getByText('0x7a9F…02cE')).toBeOnTheScreen();
    expect(card.getByText('500 DAI · 4 months')).toBeOnTheScreen();
    expect(card.getByText('Old')).toBeOnTheScreen();
    expect(card.queryByTestId('approval-flag', hiddenToo)).toBeNull();
  });

  it('keeps the name out of the real list when the scenario is off', async () => {
    await render(<ApprovalsView {...props([chain({ rows: [hacked] })])} />);
    expect(screen.queryByText('FastBridge')).toBeNull();
    expect(screen.getByText('0x7a9F…02cE')).toBeOnTheScreen();
  });

  it('titles the detail sheet with the same name', async () => {
    setSpenderNames(kitSpenderNames);
    await render(<ApprovalsView {...props([chain({ rows: [hacked] })])} />);
    await fireEvent.press(screen.getByTestId('approval-fastbridge'));
    expect(screen.getAllByText('FastBridge').length).toBeGreaterThan(1);
  });
});

describe('ApprovalsView rows with an alert', () => {
  const hackedRow = row({
    key: 'fastbridge',
    spender: spenders.fastBridge,
    chainId: 8453,
    risk: { level: 'red', badge: 'hacked', reasons: ['hack_flag_red'] },
  });
  const alert: Alert = {
    key: 'contract_hacked|8453|fastbridge',
    kind: 'contract_hacked',
    level: 'red',
    chainId: 8453,
    address: spenders.fastBridge,
    role: 'spender',
    nonce: '',
    flagId: '1',
    blockNumber: 1n,
    facts: {},
    state: 'open',
    count: 1,
    firstSeenMs: 0,
    lastSeenMs: 0,
    handledAtMs: null,
    expectedUntilMs: null,
  };

  it('opens the alert page, not the sheet, when the app has an open alert', async () => {
    const onOpenAlert = jest.fn();
    await render(
      <ApprovalsView
        {...props([chain({ chainId: 8453, name: 'Base', rows: [hackedRow] })], {
          alerts: [alert],
          onOpenAlert,
        })}
      />,
    );
    await fireEvent.press(screen.getByTestId('approval-fastbridge'));
    expect(onOpenAlert).toHaveBeenCalledWith(alert.key);
    expect(screen.queryByTestId('approval-revoke')).toBeNull();
  });

  it('opens the sheet for an app with no alert', async () => {
    const onOpenAlert = jest.fn();
    await render(
      <ApprovalsView {...props([chain({ rows: [row()] })], { alerts: [alert], onOpenAlert })} />,
    );
    await fireEvent.press(screen.getByTestId('approval-' + row().key));
    expect(onOpenAlert).not.toHaveBeenCalled();
    expect(screen.getByTestId('approval-revoke')).toBeOnTheScreen();
  });
});
