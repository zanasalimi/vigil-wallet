import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { fakeReader } from '../../test/fakes/reader';
import { fakeSigner } from '../../test/fakes/signer';
import { fakeVault } from '../../test/fakes/vault';
import { accessWith, testAccount, testServices } from '../../test/fakes/services';
import type { HistoryEntry } from '../history/build';
import type { ChainReader } from '../rpc/reader';
import type { TransactionSigner } from '../signing/signer';
import type { SentRecord } from '../store/persona';
import { theme } from '../theme';
import { WalletProvider } from '../wallet/context';
import { PendingCard, settleMs } from './PendingCard';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const other = '0x2222222222222222222222222222222222222222';

const node = (url: string, overrides: Partial<ChainReader> = {}): ChainReader =>
  fakeReader(url, {
    head: () => Promise.resolve({ number: 1000n, timestamp: 1n, baseFeePerGas: 10n }),
    priorityFee: () => Promise.resolve(2n),
    l1Fee: () => Promise.resolve(0n),
    transactionCount: () => Promise.resolve(3),
    balance: () => Promise.resolve(10n ** 18n),
    broadcast: (raw) => Promise.resolve(raw),
    ...overrides,
  });

const record: SentRecord = {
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
  sentAtMs: 0,
  kind: 'send',
  replaces: null,
  status: 'pending',
  feePaid: null,
  maxFeePerGas: 22n,
  maxPriorityFeePerGas: 2n,
  gasLimit: 21_000n,
  l1FeeBuffer: 0n,
};

const entry: HistoryEntry = {
  id: `${record.hash}:local`,
  chainId: record.chainId,
  hash: record.hash,
  direction: 'sent',
  status: 'pending',
  token: null,
  symbol: 'ETH',
  decimals: 18,
  amount: record.amount,
  counterparty: other,
  counterpartyName: null,
  atMs: 0,
  blockNumber: null,
  feePaid: null,
  local: record,
  hidden: null,
};

interface Options {
  offline?: boolean;
  reader?: ChainReader;
  signer?: TransactionSigner;
  vault?: ReturnType<typeof fakeVault>;
}

async function settle(ms = 30) {
  await act(async () => {
    if (jest.isMockFunction(setTimeout) || 'clock' in setTimeout) {
      await jest.advanceTimersByTimeAsync(ms);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function show(options: Options = {}) {
  const signer =
    options.signer ?? fakeSigner({ kind: 'signed', rawTransaction: '0x02' }, [testAccount]);
  const wallet = testServices({
    access: accessWith([options.reader ?? node('a'), node('b')]),
    signer,
    ...(options.vault === undefined ? {} : { vault: options.vault }),
  });
  const onSent = jest.fn();
  wallet.clock.now = 42_000;
  await render(
    <WalletProvider services={wallet}>
      <PendingCard
        entry={entry}
        offline={options.offline ?? false}
        account={{ ...testAccount, name: 'Account 1' }}
        onOpen={jest.fn()}
        onSent={onSent}
      />
    </WalletProvider>,
  );
  await settle();
  return { signer, onSent, wallet };
}

const status = () => screen.getByTestId(`pending-status-${entry.id}`);

describe('PendingCard', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('sets the status line at 13.5, as the kit pending card does', async () => {
    await show();
    expect(status()).toHaveStyle({ fontSize: theme.typography.detail.fontSize });
  });

  it('says how long it has been pending and offers Speed up and Cancel', async () => {
    await show();
    expect(status()).toHaveTextContent('Pending 42 s');
    expect(screen.getByTestId(`speed-up-${entry.id}`)).toBeOnTheScreen();
    expect(screen.getByTestId(`cancel-${entry.id}`)).toBeOnTheScreen();
  });

  it('draws the dots ring on the icon instead of a clock badge', async () => {
    await show();
    expect(
      screen.getByTestId('tx-icon-spinner', { includeHiddenElements: true }),
    ).toBeOnTheScreen();
  });

  it('counts up in place: a tick changes the digits and starts no morph', async () => {
    jest.useFakeTimers();
    const { wallet } = await show();
    wallet.clock.now = 43_000;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(status()).toHaveTextContent('Pending 43 s');
    expect(screen.queryByTestId('morph-previous', { includeHiddenElements: true })).toBeNull();
  });

  it('rolls over to minutes at the minute', async () => {
    jest.useFakeTimers();
    const { wallet } = await show();
    wallet.clock.now = 60_000;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(status()).toHaveTextContent('Pending 1 min');
  });

  it('morphs when the card changes state, not when the clock moves', async () => {
    await show();
    await fireEvent.press(screen.getByTestId(`speed-up-${entry.id}`));
    expect(
      screen.getAllByTestId('morph-previous', { includeHiddenElements: true }).length,
    ).toBeGreaterThan(0);
  });

  it('rests both buttons offline and says why', async () => {
    await show({ offline: true });
    expect(screen.getByTestId(`speed-up-${entry.id}`)).toBeDisabled();
    expect(screen.getByTestId(`needs-connection-${entry.id}`)).toBeOnTheScreen();
  });

  it('morphs to the extra fee on Speed up and asks for a hold', async () => {
    await show();
    await fireEvent.press(screen.getByTestId(`speed-up-${entry.id}`));
    await settle();
    expect(status()).toHaveTextContent(/^About .* more$/);
    expect(screen.getByText('Hold to speed up')).toBeOnTheScreen();
  });

  it('shows the cancel fee and a destructive hold on Cancel', async () => {
    await show();
    await fireEvent.press(screen.getByTestId(`cancel-${entry.id}`));
    await settle();
    expect(status()).toHaveTextContent(/^Cancel costs about .* more$/);
    expect(screen.getByText('Hold to cancel')).toBeOnTheScreen();
  });

  it('goes back to the two buttons without signing', async () => {
    const { signer } = await show();
    await fireEvent.press(screen.getByTestId(`speed-up-${entry.id}`));
    await settle();
    await fireEvent.press(screen.getByTestId(`replace-back-${entry.id}`));
    expect(screen.getByTestId(`speed-up-${entry.id}`)).toBeOnTheScreen();
    expect(signer).toMatchObject({ requests: [] });
  });

  it('blocks screenshots only while the hold to sign is open', async () => {
    const vault = fakeVault();
    await show({ vault });
    expect(vault.calls).not.toContain('setScreenSecure:true');
    await fireEvent.press(screen.getByTestId(`speed-up-${entry.id}`));
    await settle();
    expect(vault.calls).toContain('setScreenSecure:true');
    await fireEvent.press(screen.getByTestId(`replace-back-${entry.id}`));
    expect(vault.calls).toContain('setScreenSecure:false');
  });

  it('says it went through when the chain has used the slot', async () => {
    await show({ reader: node('a', { transactionCount: () => Promise.resolve(9) }) });
    await fireEvent.press(screen.getByTestId(`speed-up-${entry.id}`));
    await settle();
    expect(status()).toHaveTextContent('It already went through');
  });

  it('rests the hold and says how much is missing when the balance cannot pay the fee', async () => {
    await show({ reader: node('a', { balance: () => Promise.resolve(10n ** 17n) }) });
    await fireEvent.press(screen.getByTestId(`speed-up-${entry.id}`));
    await settle();
    expect(screen.getByTestId(`replace-blocked-${entry.id}`)).toHaveTextContent(
      /^You need .* more ETH for this fee\.$/,
    );
  });

  it('says so when no fee could be worked out', async () => {
    await show({ reader: fakeReader('a', { transactionCount: () => Promise.resolve(3) }) });
    await fireEvent.press(screen.getByTestId(`speed-up-${entry.id}`));
    await settle();
    expect(status()).toHaveTextContent(/Couldn't replace the transfer/);
  });
});

describe('PendingCard once sent', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('reads Sped up, folds the buttons away and lets the list read again after a beat', async () => {
    const signer = fakeSigner({ kind: 'signed', rawTransaction: '0x02' }, [testAccount]);
    const wallet = testServices({
      access: accessWith([node('a'), node('b')]),
      signer,
    });
    const onSent = jest.fn();
    await render(
      <WalletProvider services={wallet}>
        <PendingCard
          entry={entry}
          offline={false}
          account={{ ...testAccount, name: 'Account 1' }}
          onOpen={jest.fn()}
          onSent={onSent}
        />
      </WalletProvider>,
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(50);
    });
    await fireEvent.press(screen.getByTestId(`speed-up-${entry.id}`));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(50);
    });
    // The hold itself is a press-and-hold gesture; assistive tech confirms with two activations.
    const hold = screen.getByTestId(`replace-hold-${entry.id}`);
    const activate = { nativeEvent: { actionName: 'activate' } };
    await fireEvent(hold, 'accessibilityAction', activate);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(500);
    });
    await fireEvent(hold, 'accessibilityAction', activate);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });
    expect(status()).toHaveTextContent('Sped up');
    expect(screen.queryByTestId(`replace-hold-${entry.id}`)).toBeNull();
    expect(onSent).not.toHaveBeenCalled();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(settleMs);
    });
    expect(onSent).toHaveBeenCalledTimes(1);
  });
});
