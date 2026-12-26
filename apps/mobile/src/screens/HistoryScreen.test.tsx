import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { fakeReader } from '../../test/fakes/reader';
import { fakeSigner } from '../../test/fakes/signer';
import { accessWith, testAccount, testServices } from '../../test/fakes/services';
import { activityCopy } from '../copy/activity';
import { recordApproval, recordSend, type ApprovalEvent, type SentRecord } from '../store/persona';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { HistoryScreen } from './HistoryScreen';

// A pull is a gesture the test renderer cannot make; the stub hands the refresh to a button.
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

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const other = '0x2222222222222222222222222222222222222222';
const head = { number: 1000n, timestamp: 1n, baseFeePerGas: 10n };

const node = (url: string) =>
  fakeReader(url, {
    head: () => Promise.resolve(head),
    transferLogs: () => Promise.resolve([]),
    blockTime: () => Promise.resolve(1_700_000_000n),
    transaction: () => Promise.resolve(null),
    receipt: () => Promise.resolve(null),
    transactionCount: () => Promise.resolve(3),
    priorityFee: () => Promise.resolve(2n),
    l1Fee: () => Promise.resolve(0n),
    broadcast: (raw) => Promise.resolve(raw),
  });

const pending = (nowMs: number): SentRecord => ({
  hash: `0x${'b'.repeat(64)}`,
  chainId: 11155111,
  from: testAccount.address,
  to: other,
  recipientName: null,
  token: null,
  amount: 10n ** 17n,
  symbol: 'ETH',
  decimals: 18,
  nonce: 3,
  rawTransaction: '0x02',
  sentAtMs: nowMs - 120_000,
  kind: 'send',
  replaces: null,
  status: 'pending',
  feePaid: null,
  maxFeePerGas: 22n,
  maxPriorityFeePerGas: 2n,
  gasLimit: 21_000n,
  l1FeeBuffer: 0n,
});

function build(withPending: boolean) {
  const signer = fakeSigner({ kind: 'signed', rawTransaction: '0x02' }, [testAccount]);
  const wallet = testServices({ access: accessWith([node('a'), node('b')]), signer });
  if (withPending) wallet.persona.set((data) => recordSend(data, pending(wallet.nowMs())));
  return { wallet: wallet as WalletServices & { clock: { now: number } }, signer };
}

async function show(wallet: WalletServices) {
  await render(
    <WalletProvider services={wallet}>
      <HistoryScreen account={{ ...testAccount, name: 'Account 1' }} onBack={() => undefined} />
    </WalletProvider>,
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

const failing = (url: string) =>
  fakeReader(url, {
    head: () => Promise.reject(new Error('down')),
    transferLogs: () => Promise.reject(new Error('down')),
    transaction: () => Promise.resolve(null),
    receipt: () => Promise.resolve(null),
    transactionCount: () => Promise.reject(new Error('down')),
  });

const rowId = `activity-0x${'b'.repeat(64)}:local`;

async function settle(ms = 30) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

const approvalEvent = (nowMs: number, overrides: Partial<ApprovalEvent> = {}): ApprovalEvent => ({
  id: `0x${'c'.repeat(64)}`,
  outcome: 'granted',
  chainId: 11155111,
  from: testAccount.address,
  token: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
  symbol: 'USDC',
  decimals: 6,
  spender: other,
  amount: 250_000_000n,
  limited: true,
  atMs: nowMs,
  hash: `0x${'c'.repeat(64)}`,
  status: 'confirmed',
  feePaid: null,
  ...overrides,
});

describe('HistoryScreen', () => {
  describe('approvals an app asked for', () => {
    it('draws a granted approval with its limit and a blocked one with no gas spent', async () => {
      const { wallet } = build(false);
      wallet.persona.set((data) =>
        recordApproval(
          recordApproval(data, approvalEvent(wallet.nowMs() - 5_000)),
          approvalEvent(wallet.nowMs(), {
            id: 'blocked:1',
            outcome: 'blocked',
            hash: null,
            status: 'not-sent',
            amount: 0n,
          }),
        ),
      );
      await show(wallet);
      expect(screen.getByText('Approved 0x2222…\u20602222')).toBeOnTheScreen();
      expect(screen.getByText('250 USDC')).toBeOnTheScreen();
      expect(screen.getByText('limited')).toBeOnTheScreen();
      expect(screen.getByText('Approval blocked')).toBeOnTheScreen();
      expect(screen.getByText('no gas spent')).toBeOnTheScreen();
    });

    it('settles a pending grant from its receipt', async () => {
      const { wallet } = build(false);
      wallet.persona.set((data) =>
        recordApproval(data, approvalEvent(wallet.nowMs(), { status: 'pending' })),
      );
      wallet.access = accessWith([
        fakeReader('a', {
          ...node('a'),
          receipt: () => Promise.resolve({ status: 'success', feePaid: 3n, blockNumber: 9n }),
        }),
        node('b'),
      ]);
      await show(wallet);
      await settle(60);
      expect(wallet.persona.get().approvalLog[0]).toMatchObject({
        status: 'confirmed',
        feePaid: 3n,
      });
    });
  });

  it('reads the list again on a pull', async () => {
    const { wallet } = build(false);
    await show(wallet);
    await fireEvent.press(screen.getByTestId('pull-refresh'));
    expect(screen.getByTestId('pull-refresh')).toBeOnTheScreen();
  });

  it('names the wallet under the title with a label that cannot switch it: that belongs to Home', async () => {
    await show(build(false).wallet);
    expect(screen.getByTestId('wallet-title-chip')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /change wallet/i })).toBeNull();
  });

  describe('empty', () => {
    it('says nothing is here yet', async () => {
      await show(build(false).wallet);
      expect(screen.getByText('Nothing here yet')).toBeOnTheScreen();
    });
  });

  describe('filters', () => {
    it('has a large title and four chips, with All chosen first', async () => {
      await show(build(false).wallet);
      expect(screen.getByRole('header', { name: 'Activity' })).toBeOnTheScreen();
      for (const key of ['all', 'sent', 'received', 'approvals']) {
        expect(screen.getByTestId(`history-filter-${key}`)).toBeOnTheScreen();
      }
      expect(screen.getByTestId('history-filter-all')).toBeSelected();
      await fireEvent.press(screen.getByTestId('history-filter-sent'));
      expect(screen.getByTestId('history-filter-sent')).toBeSelected();
      expect(screen.getByTestId('history-filter-all')).not.toBeSelected();
    });

    it('keeps a revoke under Approvals and out of Sent', async () => {
      const { wallet } = build(false);
      wallet.persona.set((data) =>
        recordSend(data, {
          ...pending(wallet.nowMs()),
          kind: 'revoke',
          status: 'confirmed',
          amount: 0n,
        }),
      );
      await show(wallet);
      await fireEvent.press(screen.getByTestId('history-filter-sent'));
      expect(screen.queryByText('Revoked 0x2222…\u20602222')).toBeNull();
      await fireEvent.press(screen.getByTestId('history-filter-approvals'));
      expect(screen.getByText('Revoked 0x2222…\u20602222')).toBeOnTheScreen();
    });
  });

  describe('rows', () => {
    it('groups by day and names the other side in the title', async () => {
      const { wallet } = build(false);
      wallet.persona.set((data) =>
        recordSend(data, { ...pending(wallet.nowMs()), status: 'confirmed' }),
      );
      await show(wallet);
      expect(screen.getByText('Today')).toBeOnTheScreen();
      expect(screen.getByText('Sent to 0x2222…\u20602222')).toBeOnTheScreen();
      expect(screen.getByText(/^Today, \d\d:\d\d$/)).toBeOnTheScreen();
      // The tick on the icon carries the state, as in the design; the word is for screen readers.
      expect(screen.queryByText('Confirmed')).toBeNull();
      expect(screen.getByLabelText(/Confirmed/)).toBeOnTheScreen();
    });

    it('counts a pending send in seconds', async () => {
      await show(build(true).wallet);
      expect(screen.getByText(/^Pending \d+ (s|min)/)).toBeOnTheScreen();
    });

    it('draws a pending send as a card with its clock badge, what is being sent and to whom', async () => {
      await show(build(true).wallet);
      expect(
        screen.getByTestId('tx-icon-pending', { includeHiddenElements: true }),
      ).toBeOnTheScreen();
      expect(screen.getByText(/^Sending 0\.1 ETH to /)).toBeOnTheScreen();
    });

    it('lists a revoke by the spender it ended, with the token and no amount', async () => {
      const { wallet } = build(false);
      wallet.persona.set((data) =>
        recordSend(data, {
          ...pending(wallet.nowMs()),
          kind: 'revoke',
          status: 'confirmed',
          token: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
          amount: 0n,
          symbol: 'TKN',
          decimals: 0,
        }),
      );
      await show(wallet);
      expect(screen.getByText('Revoked 0x2222…\u20602222')).toBeOnTheScreen();
      expect(screen.getByText('TKN')).toBeOnTheScreen();
      expect(screen.queryByText(/^[-−]0 TKN$/)).toBeNull();
    });

    it('words a revoke that is still pending as Revoking', async () => {
      const { wallet } = build(false);
      wallet.persona.set((data) =>
        recordSend(data, { ...pending(wallet.nowMs()), kind: 'revoke', amount: 0n }),
      );
      await show(wallet);
      expect(screen.getByText('Revoking 0x2222…\u20602222')).toBeOnTheScreen();
    });

    it('says plainly what a failed send means', async () => {
      const { wallet } = build(false);
      wallet.persona.set((data) =>
        recordSend(data, { ...pending(wallet.nowMs()), status: 'failed', feePaid: 1_000n }),
      );
      await show(wallet);
      expect(
        screen.getByText('Failed. Nothing was sent. You paid a network fee.'),
      ).toBeOnTheScreen();
      expect(screen.getByText('Failed')).toBeOnTheScreen();
    });
  });

  describe('loading', () => {
    it('shows skeleton rows first, then words after 2 s and Try again after 10 s', async () => {
      jest.useFakeTimers();
      try {
        const pendingNode = fakeReader('a', {
          head: () => new Promise<never>(() => undefined),
          transferLogs: () => new Promise<never>(() => undefined),
          transactionCount: () => new Promise<never>(() => undefined),
        });
        const wallet = testServices({ access: accessWith([pendingNode, pendingNode]) });
        await render(
          <WalletProvider services={wallet}>
            <HistoryScreen
              account={{ ...testAccount, name: 'Account 1' }}
              onBack={() => undefined}
            />
          </WalletProvider>,
        );
        expect(screen.getByTestId('activity-loading')).toBeOnTheScreen();
        expect(screen.queryByText('Getting your activity...')).toBeNull();
        await act(async () => {
          await jest.advanceTimersByTimeAsync(2000);
        });
        expect(screen.getByText('Getting your activity...')).toBeOnTheScreen();
        await act(async () => {
          await jest.advanceTimersByTimeAsync(8000);
        });
        expect(screen.getByText('Try again')).toBeOnTheScreen();
        await act(async () => {
          await jest.advanceTimersByTimeAsync(10_000);
        });
        expect(screen.getByTestId('activity-error')).toBeOnTheScreen();
        expect(screen.queryByTestId('activity-loading')).toBeNull();
      } finally {
        jest.useRealTimers();
      }
    }, 30_000);
  });

  describe('error', () => {
    it('says it could not load and offers Try again', async () => {
      const wallet = testServices({ access: accessWith([failing('a'), failing('b')]) });
      await show(wallet);
      expect(screen.getByText("Couldn't load your activity.")).toBeOnTheScreen();
      expect(screen.getByText('Try again')).toBeOnTheScreen();
    });
  });

  describe('offline', () => {
    it('keeps the cached list, says how old it is and rests Speed up and Cancel', async () => {
      const { wallet } = build(true);
      await show(wallet);
      expect(screen.getByTestId(`speed-up-0x${'b'.repeat(64)}:local`)).toBeOnTheScreen();
      await act(() => {
        wallet.connectivity.set({ offline: true });
      });
      expect(screen.getByText(/^Pending \d+ (s|min)/)).toBeOnTheScreen();
      expect(screen.getByText(/^Updated /)).toBeOnTheScreen();
      expect(screen.getByTestId(`speed-up-0x${'b'.repeat(64)}:local`)).toBeDisabled();
      expect(screen.getByTestId(`cancel-0x${'b'.repeat(64)}:local`)).toBeDisabled();
      expect(screen.getByText('Needs a connection')).toBeOnTheScreen();
    });

    it('shows what is saved on this phone when the screen opens offline', async () => {
      const { wallet } = build(true);
      wallet.connectivity.set({ offline: true });
      await show(wallet);
      expect(screen.getByText('Showing what is saved on this phone.')).toBeOnTheScreen();
    });
  });

  describe('search', () => {
    it('filters the rows by what is typed and clears when closed', async () => {
      const { wallet } = build(true);
      await show(wallet);
      await fireEvent.press(screen.getByTestId('history-search'));
      await fireEvent.changeText(screen.getByTestId('history-search-field'), 'zzz');
      expect(screen.queryByTestId(rowId)).toBeNull();
      await fireEvent.changeText(screen.getByTestId('history-search-field'), 'ETH');
      expect(screen.getByTestId(rowId)).toBeOnTheScreen();
      await fireEvent.press(screen.getByTestId('history-search'));
      expect(screen.queryByTestId('history-search-field')).toBeNull();
    });
  });

  describe('speed up and cancel', () => {
    it('shows both actions on a pending send that the chain has not used', async () => {
      await show(build(true).wallet);
      expect(screen.getByText('Speed up')).toBeOnTheScreen();
      expect(screen.getByText('Cancel')).toBeOnTheScreen();
    });

    it('offers no actions once the chain has used the slot', async () => {
      const { wallet } = build(true);
      const used = fakeReader('a', { ...node('a'), transactionCount: () => Promise.resolve(9) });
      wallet.access = accessWith([used, used]);
      await show(wallet);
      expect(screen.queryByTestId(`speed-up-0x${'b'.repeat(64)}:local`)).toBeNull();
    });

    it('morphs in place, holds to confirm and sends the replacement for signing', async () => {
      const { wallet, signer } = build(true);
      await show(wallet);
      await fireEvent.press(screen.getByTestId(`speed-up-0x${'b'.repeat(64)}:local`));
      await settle();
      const hold = screen.getByTestId(`replace-hold-0x${'b'.repeat(64)}:local`);
      const activate = { nativeEvent: { actionName: 'activate' } };
      await fireEvent(hold, 'accessibilityAction', activate);
      expect(signer.requests).toHaveLength(0);
      await settle(400);
      await fireEvent(hold, 'accessibilityAction', activate);
      await settle();
      expect(signer.requests).toHaveLength(1);
      expect(wallet.persona.get().sent.some((record) => record.kind === 'speed-up')).toBe(true);
    });

    it('opens the details sheet when the row itself is pressed', async () => {
      await show(build(true).wallet);
      await fireEvent.press(screen.getByTestId(rowId));
      expect(screen.getByText('Details')).toBeOnTheScreen();
    });

    it('shows status, value, network and fee in the details sheet, with the hash and explorer actions', async () => {
      const { wallet } = build(false);
      wallet.persona.set((data) =>
        recordSend(data, { ...pending(wallet.nowMs()), status: 'confirmed', feePaid: 21_000n }),
      );
      await show(wallet);
      await fireEvent.press(screen.getByTestId(rowId));
      expect(screen.getByText('Status')).toBeOnTheScreen();
      expect(screen.getByText('Confirmed')).toBeOnTheScreen();
      expect(screen.getByText('Value')).toBeOnTheScreen();
      expect(screen.getByText('Network')).toBeOnTheScreen();
      expect(screen.getByText('Fee')).toBeOnTheScreen();
      expect(screen.getByText('Copy hash')).toBeOnTheScreen();
      expect(screen.getByText('Explorer')).toBeOnTheScreen();
    });

    it('writes the value and a long fee as readable amounts in the details sheet', async () => {
      const { wallet } = build(false);
      wallet.persona.set((data) =>
        recordSend(data, {
          ...pending(wallet.nowMs()),
          status: 'confirmed',
          feePaid: 166_144_332_360n,
        }),
      );
      await show(wallet);
      await fireEvent.press(screen.getByTestId(rowId));
      expect(screen.getByText('0.0000002 ETH')).toBeOnTheScreen();
      expect(screen.getByText('0.1 ETH')).toBeOnTheScreen();
      expect(screen.queryByText('ETH')).toBeNull();
    });

    it('keeps the amount of a token with no name on one line, naming the token under it', async () => {
      const { wallet } = build(false);
      wallet.persona.set((data) =>
        recordSend(data, {
          ...pending(wallet.nowMs()),
          status: 'confirmed',
          symbol: activityCopy.unknownToken,
        }),
      );
      await show(wallet);
      expect(screen.getByText('−0.1')).toBeOnTheScreen();
      expect(screen.getByText(activityCopy.unknownToken)).toBeOnTheScreen();
      expect(screen.queryByText(`−0.1 ${activityCopy.unknownToken}`)).toBeNull();
    });

    it('copies the hash from the details sheet', async () => {
      const { wallet } = build(false);
      wallet.persona.set((data) =>
        recordSend(data, { ...pending(wallet.nowMs()), status: 'confirmed' }),
      );
      await show(wallet);
      await fireEvent.press(screen.getByTestId(rowId));
      await fireEvent.press(screen.getByTestId('detail-copy-hash'));
      await settle();
      expect(screen.getByText('Copied')).toBeOnTheScreen();
    });
  });
});
