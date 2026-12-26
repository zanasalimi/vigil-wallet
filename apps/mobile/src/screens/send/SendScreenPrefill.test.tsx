import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { fakeReader } from '../../../test/fakes/reader';
import { fakeSigner } from '../../../test/fakes/signer';
import { accessWith, testAccount, testServices } from '../../../test/fakes/services';
import { balanceKey } from '../../store/persona';
import type { SendPrefill } from '../../send/scan';
import { WalletProvider } from '../../wallet/context';
import type { WalletServices } from '../../wallet/services';
import { SendScreen } from './SendScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const other = '0x1111111111111111111111111111111111111111';
const sepoliaUsdc = '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238';
const ether = 10n ** 18n;
const head = { number: 100n, timestamp: 1000n, baseFeePerGas: 10n };

const node = (url: string) =>
  fakeReader(url, {
    head: () => Promise.resolve(head),
    balance: () => Promise.resolve(ether),
    tokenBalances: (_owner, tokens) => Promise.resolve(tokens.map(() => 0n)),
    code: () => Promise.resolve('0x'),
    transactionCount: () => Promise.resolve(3),
    priorityFee: () => Promise.resolve(2n),
    broadcast: (raw) => Promise.resolve(raw),
    estimateGas: () => Promise.resolve(21_000n),
    l1Fee: () => Promise.resolve(0n),
  });

/** A wallet that holds ether on Sepolia and none of any token. */
function services(): WalletServices {
  const base = testServices({ access: accessWith([node('a'), node('b')]) });
  const signer = fakeSigner({ kind: 'unavailable' }, [testAccount]);
  base.persona.set((data) => ({
    ...data,
    balances: {
      [balanceKey(11155111, testAccount.address)]: {
        chainId: 11155111,
        account: testAccount.address,
        native: ether,
        nativeAgreement: 'agree',
        tokens: [],
        blockNumber: 100n,
        atMs: base.nowMs(),
      },
    },
  }));
  return { ...base, signer };
}

async function show(wallet: WalletServices, prefill?: SendPrefill) {
  await render(
    <WalletProvider services={wallet}>
      <SendScreen
        account={{ ...testAccount, name: 'Account 1' }}
        {...(prefill === undefined ? {} : { prefill })}
        onScan={() => undefined}
        onClose={() => undefined}
        onSent={() => undefined}
      />
    </WalletProvider>,
  );
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

describe('a payment code for a token the wallet does not hold', () => {
  // `ethereum:<USDC>@11155111/transfer?address=<other>&uint256=500000` asks for 0.5 USDC.
  it('never carries the token amount over to the native coin', async () => {
    await show(services(), { recipient: other, amountText: '0.5', token: sepoliaUsdc });
    await settle();
    expect(screen.queryByDisplayValue('0.5')).toBeNull();
  });

  it('says so and stays on the recipient step', async () => {
    await show(services(), { recipient: other, amountText: '0.5', token: sepoliaUsdc });
    await settle();
    expect(screen.getByText("You don't hold USDC on Sepolia.")).toBeOnTheScreen();
    expect(screen.queryByTestId('send-asset')).toBeNull();
  });

  it('leaves the amount empty when the person continues anyway', async () => {
    await show(services(), { recipient: other, amountText: '0.5', token: sepoliaUsdc });
    await settle();
    await fireEvent.press(screen.getByTestId('send-continue'));
    await settle();
    expect(screen.getByTestId('send-asset')).toBeOnTheScreen();
    expect(screen.queryByDisplayValue('0.5')).toBeNull();
  });
});

describe('a pasted name in place of a copied address', () => {
  const copied = '0x2222333333333333333333333333333333332222';

  it('notes a name that arrives in the field in one step as a paste', async () => {
    const wallet = services();
    wallet.clipboard.remember(copied);
    const notePaste = jest.spyOn(wallet.clipboard, 'notePaste');
    await show(wallet);
    await fireEvent.changeText(screen.getByTestId('send-recipient-input'), 'vigil-pay.eth');
    await settle();
    expect(notePaste).toHaveBeenCalledWith('vigil-pay.eth');
  });
});

describe('the Send title', () => {
  it('names who is paid from the first frame of a request with an amount', async () => {
    await show(services(), { recipient: other, amountText: '0.5' });
    expect(screen.getByRole('header', { name: 'Send to 0x1111\u20261111' })).toBeOnTheScreen();
    expect(screen.queryByRole('header', { name: 'Send' })).toBeNull();
    await settle();
    expect(screen.getByRole('header', { name: 'Send to 0x1111\u20261111' })).toBeOnTheScreen();
  });
});
