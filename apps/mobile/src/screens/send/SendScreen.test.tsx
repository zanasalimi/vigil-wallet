import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { fakeReader } from '../../../test/fakes/reader';
import { fakeSigner } from '../../../test/fakes/signer';
import { accessWith, testAccount, testServices } from '../../../test/fakes/services';
import { balanceKey } from '../../store/persona';
import { WalletProvider } from '../../wallet/context';
import type { WalletServices } from '../../wallet/services';
import { SendScreen } from './SendScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const other = '0x1111111111111111111111111111111111111111';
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

function services(
  outcome: Parameters<typeof fakeSigner>[0],
): WalletServices & { signer: ReturnType<typeof fakeSigner> } {
  const base = testServices({ access: accessWith([node('a'), node('b')]) });
  const signer = fakeSigner(outcome, [testAccount]);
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

async function show(wallet: WalletServices, onSent = jest.fn()) {
  await render(
    <WalletProvider services={wallet}>
      <SendScreen
        account={{ ...testAccount, name: 'Account 1' }}
        onScan={() => undefined}
        onClose={() => undefined}
        onSent={onSent}
      />
    </WalletProvider>,
  );
  return onSent;
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

async function toAmountStep() {
  await fireEvent.changeText(screen.getByTestId('send-recipient-input'), other);
  await settle();
  await fireEvent.press(screen.getByTestId('send-continue'));
}

describe('SendScreen', () => {
  it('cannot continue with an empty recipient', async () => {
    await show(services({ kind: 'unavailable' }));
    expect(screen.getByTestId('send-continue')).toBeDisabled();
  });

  it('explains a typo in the address', async () => {
    await show(services({ kind: 'unavailable' }));
    await fireEvent.changeText(
      screen.getByTestId('send-recipient-input'),
      '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAEd',
    );
    expect(screen.getByText(/typo/)).toBeOnTheScreen();
  });

  it('refuses the burn address', async () => {
    await show(services({ kind: 'unavailable' }));
    await fireEvent.changeText(
      screen.getByTestId('send-recipient-input'),
      '0x0000000000000000000000000000000000000000',
    );
    await settle();
    expect(screen.getByText(/Nobody controls this address/)).toBeOnTheScreen();
    expect(screen.getByTestId('send-continue')).toBeDisabled();
  });

  it('warns about an address that has not been used before', async () => {
    await show(services({ kind: 'unavailable' }));
    await fireEvent.changeText(screen.getByTestId('send-recipient-input'), other);
    await settle();
    expect(screen.getByText(/haven't sent to this address before/)).toBeOnTheScreen();
  });

  it('says why Continue is off when the recipient cannot be checked on two sources', async () => {
    const down = (url: string) =>
      fakeReader(url, { code: () => Promise.reject(new Error('endpoint down')) });
    const wallet = {
      ...services({ kind: 'unavailable' }),
      access: accessWith([down('a'), down('b')]),
    };
    await show(wallet);
    await fireEvent.changeText(screen.getByTestId('send-recipient-input'), other);
    await settle();
    expect(screen.getByTestId('recipient-unverified')).toBeOnTheScreen();
    expect(screen.getByTestId('send-continue')).toBeDisabled();
  });

  it('asks the user to confirm a lookalike before continuing', async () => {
    const wallet = services({ kind: 'unavailable' });
    wallet.persona.set((data) => ({
      ...data,
      contacts: [{ name: 'Sam', address: '0x1111111111111111111111111111111111111111' }],
    }));
    await show(wallet);
    await fireEvent.changeText(
      screen.getByTestId('send-recipient-input'),
      '0x1111222222222222222222222222222222221111',
    );
    await settle();
    expect(screen.getByText(/looks like Sam/)).toBeOnTheScreen();
    expect(screen.getByTestId('send-continue')).toBeDisabled();
    await fireEvent.press(screen.getByLabelText(/I checked every character/));
    expect(screen.getByTestId('send-continue')).toBeEnabled();
  });

  it('names the asset and the network above the amount', async () => {
    await show(services({ kind: 'unavailable' }));
    await toAmountStep();
    expect(screen.getByTestId('send-asset')).toHaveTextContent('ETH on Sepolia');
  });

  it('keeps Review off for an amount over the balance', async () => {
    await show(services({ kind: 'unavailable' }));
    await toAmountStep();
    await settle();
    await fireEvent.changeText(screen.getByTestId('send-amount-input'), '5');
    expect(screen.getByText(/more than your balance/)).toBeOnTheScreen();
    expect(screen.getByTestId('send-review')).toBeDisabled();
  });

  it('sends through the signer and reports the hash', async () => {
    const wallet = services({ kind: 'signed', rawTransaction: '0x02' });
    const onSent = await show(wallet);
    await toAmountStep();
    await settle();
    await fireEvent.changeText(screen.getByTestId('send-amount-input'), '0.5');
    await fireEvent.press(screen.getByTestId('send-review'));
    await settle();
    expect(wallet.signer.requests).toHaveLength(1);
    expect(wallet.signer.requests[0]?.chainId).toBe(11155111);
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(onSent).toHaveBeenLastCalledWith(
      expect.objectContaining({ amount: '0.5 ETH', to: '0x1111…1111' }),
    );
    expect(wallet.persona.get().sent).toHaveLength(1);
  });

  it('says so when the build has no signer', async () => {
    const wallet = services({ kind: 'unavailable' });
    const onSent = await show(wallet);
    await toAmountStep();
    await settle();
    await fireEvent.changeText(screen.getByTestId('send-amount-input'), '0.5');
    await fireEvent.press(screen.getByTestId('send-review'));
    await settle();
    expect(screen.getByText("Signing isn't available in this build yet.")).toBeOnTheScreen();
    expect(onSent).not.toHaveBeenCalled();
  });

  it('keeps the user on the amount screen when they cancel in the sheet', async () => {
    const wallet = services({ kind: 'cancelled' });
    const onSent = await show(wallet);
    await toAmountStep();
    await settle();
    await fireEvent.changeText(screen.getByTestId('send-amount-input'), '0.5');
    await fireEvent.press(screen.getByTestId('send-review'));
    await settle();
    expect(onSent).not.toHaveBeenCalled();
    expect(screen.getByTestId('send-review')).toBeEnabled();
  });

  it('turns Review off while offline', async () => {
    const wallet = services({ kind: 'unavailable' });
    await show(wallet);
    await toAmountStep();
    await settle();
    await act(() => {
      wallet.connectivity.set({ offline: true });
      return Promise.resolve();
    });
    await fireEvent.changeText(screen.getByTestId('send-amount-input'), '0.5');
    expect(screen.getByText("You're offline. Connect to send.")).toBeOnTheScreen();
    expect(screen.getByTestId('send-review')).toBeDisabled();
  });
});
