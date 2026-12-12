import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { fakeReader } from '../../test/fakes/reader';
import { fakeSigner } from '../../test/fakes/signer';
import { accessWith, testAccount, testServices } from '../../test/fakes/services';
import { recordSend, type SentRecord } from '../store/persona';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { HistoryScreen } from './HistoryScreen';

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

describe('HistoryScreen', () => {
  it('shows an empty state for a new account', async () => {
    await show(build(false).wallet);
    expect(screen.getByText('Nothing here yet')).toBeOnTheScreen();
  });

  it('has a large title and the filters as chips, with All chosen first', async () => {
    await show(build(false).wallet);
    expect(screen.getByRole('header', { name: 'Activity' })).toBeOnTheScreen();
    expect(screen.getByTestId('history-filter-all')).toBeSelected();
    await fireEvent.press(screen.getByTestId('history-filter-sent'));
    expect(screen.getByTestId('history-filter-sent')).toBeSelected();
    expect(screen.getByTestId('history-filter-all')).not.toBeSelected();
  });

  it('draws a pending send with its glyph and a clock badge', async () => {
    await show(build(true).wallet);
    expect(
      screen.getByTestId('tx-icon-pending', { includeHiddenElements: true }),
    ).toBeOnTheScreen();
  });

  it('shows the one-time note and remembers that it was dismissed', async () => {
    const { wallet } = build(false);
    await show(wallet);
    expect(screen.getByText(/ETH sent to you from elsewhere/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Got it'));
    expect(wallet.persona.get().historyNoteSeen).toBe(true);
  });

  it('lists a revoke by what it removed, with no amount', async () => {
    const { wallet } = build(false);
    wallet.persona.set((data) =>
      recordSend(data, {
        ...pending(wallet.nowMs()),
        kind: 'revoke',
        token: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
        amount: 0n,
        symbol: 'TKN',
        decimals: 0,
      }),
    );
    await show(wallet);
    expect(screen.getByText(/^Revoked TKN access for 0x2222/)).toBeOnTheScreen();
    expect(screen.queryByText(/^[-−]0 TKN$/)).toBeNull();
  });

  it('lists a pending send with its status', async () => {
    await show(build(true).wallet);
    expect(screen.getByText(/Pending/)).toBeOnTheScreen();
  });

  it('keeps the shortened recipient on one line by joining it across the ellipsis', async () => {
    await show(build(true).wallet);
    expect(screen.getByText('Sent ETH to 0x2222…⁠2222')).toBeOnTheScreen();
  });

  it('speeds up a pending send with the Fast fee by default', async () => {
    const { wallet, signer } = build(true);
    await show(wallet);
    await fireEvent.press(screen.getByTestId(`activity-0x${'b'.repeat(64)}:local`));
    await fireEvent.press(screen.getByTestId('speed-up'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(screen.getByTestId('option-fast')).toBeSelected();
    await fireEvent.press(screen.getByTestId('confirm-replace'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(signer.requests).toHaveLength(1);
    expect(wallet.persona.get().sent.some((record) => record.kind === 'speed-up')).toBe(true);
  });

  it('offers only one fee level when cancelling', async () => {
    const { wallet } = build(true);
    await show(wallet);
    await fireEvent.press(screen.getByTestId(`activity-0x${'b'.repeat(64)}:local`));
    await fireEvent.press(screen.getByTestId('cancel-send'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(screen.queryByTestId('option-fastest')).toBeNull();
    expect(screen.getByText('Cancel this send?')).toBeOnTheScreen();
  });
});
