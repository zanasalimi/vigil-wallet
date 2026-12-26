import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { fakeReader } from '../../test/fakes/reader';
import { fakeSigner } from '../../test/fakes/signer';
import { accessWith, testAccount, testServices } from '../../test/fakes/services';
import { recordSend, type SentRecord } from '../store/persona';
import { WalletProvider } from '../wallet/context';
import { HomeScreen } from './HomeScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

const head = { number: 1000n, timestamp: 1n, baseFeePerGas: 10n };
const hash = `0x${'b'.repeat(64)}` as const;

const node = (url: string) =>
  fakeReader(url, {
    head: () => Promise.resolve(head),
    balance: () => Promise.resolve(10n ** 18n),
    tokenBalances: (_owner, tokens) => Promise.resolve(tokens.map(() => 0n)),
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
  hash,
  chainId: 11155111,
  from: testAccount.address,
  to: '0x2222222222222222222222222222222222222222',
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

async function showActivity(status: SentRecord['status'] = 'pending') {
  const signer = fakeSigner({ kind: 'signed', rawTransaction: '0x02' }, [testAccount]);
  const wallet = testServices({ access: accessWith([node('a'), node('b')]), signer });
  wallet.persona.set((data) => recordSend(data, { ...pending(wallet.nowMs()), status }));
  const noop = () => undefined;
  await render(
    <WalletProvider services={wallet}>
      <HomeScreen
        account={{ ...testAccount, name: 'Account 1' }}
        onSend={noop}
        onReceive={noop}
        onApprovals={noop}
        onVault={noop}
        onAlerts={noop}
        onScan={noop}
        onOpenToken={noop}
        onBackUp={noop}
        onProtection={noop}
      />
    </WalletProvider>,
  );
  await fireEvent.press(screen.getByTestId('home-tab-activity'));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  return wallet;
}

describe('Home Activity empty', () => {
  it('says there is no activity yet and what will show up', async () => {
    const wallet = testServices({ access: accessWith([node('a'), node('b')]) });
    const noop = () => undefined;
    await render(
      <WalletProvider services={wallet}>
        <HomeScreen
          account={{ ...testAccount, name: 'Account 1' }}
          onSend={noop}
          onReceive={noop}
          onApprovals={noop}
          onVault={noop}
          onAlerts={noop}
          onScan={noop}
          onOpenToken={noop}
          onBackUp={noop}
          onProtection={noop}
        />
      </WalletProvider>,
    );
    await fireEvent.press(screen.getByTestId('home-tab-activity'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(screen.getByText('No activity yet')).toBeOnTheScreen();
    expect(screen.getByText('Sends, receipts and approvals show up here.')).toBeOnTheScreen();
  });
});

describe('Home Activity', () => {
  it('opens that transaction in a details sheet instead of leaving Home', async () => {
    await showActivity('confirmed');
    await fireEvent.press(screen.getByTestId(`activity-${hash}:local`));
    expect(screen.getByText('Details')).toBeOnTheScreen();
    expect(screen.getByText('Status')).toBeOnTheScreen();
  });

  it('lists a send that is still pending as soon as it was made', async () => {
    await showActivity();
    expect(screen.getByTestId(`activity-${hash}:local`)).toBeOnTheScreen();
    expect(screen.getByText(/^Pending \d+ (s|min)/)).toBeOnTheScreen();
  });

  it('lists rows flat, each naming its own day, with no day headings above them', async () => {
    await showActivity('confirmed');
    expect(screen.queryByText('Today')).toBeNull();
    expect(screen.getByText(/^Today, \d\d:\d\d$/)).toBeOnTheScreen();
  });

  it('has no filter chips, as the kit draws the tab: those belong to the Activity screen', async () => {
    await showActivity('confirmed');
    for (const key of ['all', 'sent', 'received', 'approvals']) {
      expect(screen.queryByTestId(`history-filter-${key}`)).toBeNull();
    }
    expect(screen.getByTestId(`activity-${hash}:local`)).toBeOnTheScreen();
  });

  it('leaves older transactions to the Activity screen', async () => {
    await showActivity('confirmed');
    expect(screen.queryByText('Load older')).toBeNull();
  });

  it('offers Speed up and Cancel on a pending send and rests them offline', async () => {
    const wallet = await showActivity();
    expect(screen.getByTestId(`speed-up-${hash}:local`)).toBeOnTheScreen();
    expect(screen.getByTestId(`cancel-${hash}:local`)).toBeOnTheScreen();
    await act(() => {
      wallet.connectivity.set({ offline: true });
    });
    expect(screen.getByTestId(`speed-up-${hash}:local`)).toBeDisabled();
  });

  it('morphs the card to the hold to speed up in place', async () => {
    await showActivity();
    await fireEvent.press(screen.getByTestId(`speed-up-${hash}:local`));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(screen.getByTestId(`replace-hold-${hash}:local`)).toBeOnTheScreen();
  });
});
