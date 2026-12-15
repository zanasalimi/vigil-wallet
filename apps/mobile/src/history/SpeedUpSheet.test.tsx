import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { fakeReader } from '../../test/fakes/reader';
import { fakeSigner } from '../../test/fakes/signer';
import { accessWith, testAccount, testServices } from '../../test/fakes/services';
import type { SentRecord } from '../store/persona';
import type { TransactionSigner } from '../signing/signer';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import type { ChainReader } from '../rpc/reader';
import type { ReplaceKind } from '../send/replace';
import type { HistoryEntry } from './build';
import { SpeedUpSheet } from './SpeedUpSheet';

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

const entry = (overrides: Partial<HistoryEntry> = {}): HistoryEntry => ({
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
  ...overrides,
});

interface Options {
  kind?: ReplaceKind;
  offline?: boolean;
  entry?: HistoryEntry;
  reader?: ChainReader;
  signer?: TransactionSigner;
}

async function show(options: Options = {}) {
  const reader = options.reader ?? node('a');
  const signer =
    options.signer ?? fakeSigner({ kind: 'signed', rawTransaction: '0x02' }, [testAccount]);
  const wallet: WalletServices = testServices({
    access: accessWith([reader, node('b')]),
    signer,
  });
  const props = { onClose: jest.fn(), onSent: jest.fn() };
  await render(
    <WalletProvider services={wallet}>
      <SpeedUpSheet
        entry={options.entry ?? entry()}
        kind={options.kind ?? 'speed-up'}
        account={{ ...testAccount, name: 'Account 1' }}
        offline={options.offline ?? false}
        {...props}
      />
    </WalletProvider>,
  );
  await settle();
  return { wallet, signer, ...props };
}

async function settle(ms = 30) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

describe('SpeedUpSheet', () => {
  describe('speed up', () => {
    it('offers one action and what it costs on top', async () => {
      await show();
      expect(screen.getByText('Speed up this transfer')).toBeOnTheScreen();
      expect(screen.getByText('Pay a higher fee so it confirms sooner.')).toBeOnTheScreen();
      expect(screen.getByTestId('replace-extra')).toHaveTextContent(/^About .* ETH more$/);
      expect(screen.getByText('Speed up')).toBeOnTheScreen();
    });

    it('keeps the fee levels and the technical detail inside Details', async () => {
      await show();
      expect(screen.queryByTestId('replace-level-slow')).toBeNull();
      await fireEvent.press(screen.getByTestId('replace-details'));
      for (const level of ['slow', 'normal', 'fast']) {
        expect(screen.getByTestId(`replace-level-${level}`)).toBeOnTheScreen();
      }
      expect(screen.getByTestId('replace-level-normal')).toBeSelected();
      expect(screen.getByText('Transfer number 3, read from the network')).toBeOnTheScreen();
      await fireEvent.press(screen.getByTestId('replace-level-fast'));
      expect(screen.getByTestId('replace-level-fast')).toBeSelected();
    });

    it('hands the replacement to the signer in the original slot and closes', async () => {
      const { signer, onSent, onClose } = await show();
      await fireEvent.press(screen.getByTestId('replace-confirm'));
      await settle();
      expect(signer).toMatchObject({ requests: [expect.anything()] });
      expect(onSent).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('cancel', () => {
    it('explains the replacement and asks for a hold', async () => {
      await show({ kind: 'cancel' });
      expect(screen.getByText('Cancel this transfer')).toBeOnTheScreen();
      expect(screen.getByText(/Vigil sends a replacement that does nothing/)).toBeOnTheScreen();
      expect(screen.getByText('Hold to cancel')).toBeOnTheScreen();
      expect(screen.queryByTestId('replace-extra')).toBeNull();
    });

    it('has no fee levels to pick from', async () => {
      await show({ kind: 'cancel' });
      await fireEvent.press(screen.getByTestId('replace-details'));
      expect(screen.queryByTestId('replace-level-slow')).toBeNull();
    });
  });

  describe('already confirmed', () => {
    it('says it went through when the transfer is no longer pending', async () => {
      const { onClose } = await show({ entry: entry({ status: 'confirmed' }) });
      expect(screen.getByText('It already went through')).toBeOnTheScreen();
      expect(screen.getByText("There's nothing left to speed up or cancel.")).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Close'));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('says it went through when the chain has already used the slot', async () => {
      await show({ reader: node('a', { transactionCount: () => Promise.resolve(9) }) });
      expect(screen.getByText('It already went through')).toBeOnTheScreen();
    });
  });

  describe('disabled', () => {
    it('rests with the reason in words while offline', async () => {
      await show({ offline: true });
      expect(screen.getByTestId('replace-confirm')).toBeDisabled();
      expect(screen.getAllByText('Needs a connection').length).toBeGreaterThan(0);
    });

    it('says how much is missing when the balance cannot pay the fee', async () => {
      await show({ reader: node('a', { balance: () => Promise.resolve(10n ** 17n) }) });
      expect(screen.getByText(/^You need .* more ETH for this fee\.$/)).toBeOnTheScreen();
      expect(screen.getByTestId('replace-confirm')).toBeDisabled();
    });
  });

  describe('error', () => {
    it('says the replacement could not be sent and lets the user try again', async () => {
      const failing = node('a', { broadcast: () => Promise.reject(new Error('timeout')) });
      const signer = fakeSigner({ kind: 'signed', rawTransaction: '0x02' }, [testAccount]);
      const wallet: WalletServices = testServices({
        access: accessWith([
          failing,
          node('b', { broadcast: () => Promise.reject(new Error('x')) }),
        ]),
        signer,
      });
      await render(
        <WalletProvider services={wallet}>
          <SpeedUpSheet
            entry={entry()}
            kind="speed-up"
            account={{ ...testAccount, name: 'Account 1' }}
            offline={false}
            onClose={jest.fn()}
            onSent={jest.fn()}
          />
        </WalletProvider>,
      );
      await settle();
      await fireEvent.press(screen.getByTestId('replace-confirm'));
      await settle();
      expect(
        screen.getByText("Couldn't replace the transfer. Check your connection and try again."),
      ).toBeOnTheScreen();
      expect(screen.getByTestId('replace-confirm')).not.toBeDisabled();
    });

    it('says so when no fee could be worked out', async () => {
      await show({ reader: fakeReader('a', { transactionCount: () => Promise.resolve(3) }) });
      expect(screen.getByTestId('replace-failed')).toBeOnTheScreen();
    });
  });

  describe('slow', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('speaks after 2 s and offers only Keep waiting after 10 s, never a way to cancel', async () => {
      const signer: TransactionSigner = {
        accounts: () => Promise.resolve([testAccount]),
        requestSignature: () => new Promise<never>(() => undefined),
      };
      const reader = node('a');
      const wallet: WalletServices = testServices({
        access: accessWith([reader, node('b')]),
        signer,
      });
      await render(
        <WalletProvider services={wallet}>
          <SpeedUpSheet
            entry={entry()}
            kind="speed-up"
            account={{ ...testAccount, name: 'Account 1' }}
            offline={false}
            onClose={jest.fn()}
            onSent={jest.fn()}
          />
        </WalletProvider>,
      );
      await act(async () => {
        await jest.advanceTimersByTimeAsync(50);
      });
      await fireEvent.press(screen.getByTestId('replace-confirm'));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(2000);
      });
      expect(screen.getByText('Sending the replacement...')).toBeOnTheScreen();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(8000);
      });
      expect(screen.getByText('You can check Activity.')).toBeOnTheScreen();
      expect(screen.getByText('Keep waiting')).toBeOnTheScreen();
      expect(screen.queryByText('Cancel')).toBeNull();
      await fireEvent.press(screen.getByText('Keep waiting'));
      expect(screen.queryByText('You can check Activity.')).toBeNull();
    });
  });
});
