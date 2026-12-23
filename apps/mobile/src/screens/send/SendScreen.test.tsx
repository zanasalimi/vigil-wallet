import { act, fireEvent, render, screen, within } from '@testing-library/react-native';

import { mockBackButton } from '../../../test/backButton';
import { fakeReader } from '../../../test/fakes/reader';
import { confirmHold } from '../../../test/fakes/hold';
import { fakeSigner } from '../../../test/fakes/signer';
import { fakeVault } from '../../../test/fakes/vault';
import { bookOf, pairingOf, vaultOf } from '../../../test/fakes/adapter';
import type { ReceiptInfo } from '../../rpc/reader';
import { accessWith, testAccount, testServices } from '../../../test/fakes/services';
import { balanceKey } from '../../store/persona';
import { createBookHandle } from '../../vaultbook/bookStore';
import { codeRetryPausesMs } from '../../send/useRecipient';
import { WalletProvider } from '../../wallet/context';
import type { WalletServices } from '../../wallet/services';
import { SendScreen } from './SendScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

// Only the contact tests turn it on: the save morph is a timed animation the others do not wait for.
let mockReducedMotion = false;
jest.mock('../../components/useReducedMotion', () => ({
  ...jest.requireActual<typeof import('../../components/useReducedMotion')>(
    '../../components/useReducedMotion',
  ),
  useReducedMotion: () => mockReducedMotion,
}));

const other = '0x1111111111111111111111111111111111111111';
const ether = 10n ** 18n;
const head = { number: 100n, timestamp: 1000n, baseFeePerGas: 10n };

const node = (url: string, receipt?: ReceiptInfo) =>
  fakeReader(url, {
    ...(receipt === undefined ? {} : { receipt: () => Promise.resolve(receipt) }),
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
  receipt?: ReceiptInfo,
): WalletServices & { signer: ReturnType<typeof fakeSigner> } {
  const base = testServices({ access: accessWith([node('a', receipt), node('b')]) });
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
  const answered = { envelope: 'e30=', requestHash: 'abcd', minBlock: '100' };
  const backend = {
    ...base.backend,
    verdict: () => Promise.resolve({ ok: true as const, verdict: answered, implementations: [] }),
  };
  return { ...base, backend, signer };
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

/** Types digits and points on the pad, which is the only way to enter an amount. */
async function typeAmount(text: string) {
  for (const key of text) {
    await fireEvent.press(
      screen.getByRole('button', { name: key === '.' ? 'Decimal point' : key }),
    );
  }
}

async function toChecks(text = '0.5') {
  await typeAmount(text);
  await fireEvent.press(screen.getByTestId('send-review'));
  await settle();
}

async function toAmountStep() {
  await fireEvent.changeText(screen.getByTestId('send-recipient-input'), other);
  await settle();
  await fireEvent.press(screen.getByTestId('send-continue'));
  await settle();
}

describe('SendScreen', () => {
  it('cannot continue with an empty recipient', async () => {
    await show(services({ kind: 'unavailable' }));
    expect(screen.queryByTestId('send-continue')).toBeNull();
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
    expect(screen.getByText(/can't receive funds you can get back/)).toBeOnTheScreen();
    expect(screen.getByTestId('send-continue')).toBeDisabled();
  });

  it('warns about an address that has not been used before', async () => {
    await show(services({ kind: 'unavailable' }));
    await fireEvent.changeText(screen.getByTestId('send-recipient-input'), other);
    await settle();
    expect(screen.getByText('First time sending here')).toBeOnTheScreen();
  });

  it('retries a failed check by itself, then lets the person try again in place', async () => {
    jest.useFakeTimers();
    let up = false;
    const flaky = (url: string) =>
      fakeReader(url, {
        code: () => (up ? Promise.resolve('0x') : Promise.reject(new Error('endpoint down'))),
      });
    const wallet = {
      ...services({ kind: 'unavailable' }),
      access: accessWith([flaky('a'), flaky('b')]),
    };
    await show(wallet);
    await fireEvent.changeText(screen.getByTestId('send-recipient-input'), other);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(codeRetryPausesMs[0]);
    });
    expect(screen.queryByTestId('recipient-unverified')).toBeNull();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(codeRetryPausesMs[1]);
    });
    expect(screen.getByTestId('recipient-unverified')).toBeOnTheScreen();
    expect(screen.getByTestId('send-continue')).toBeDisabled();

    up = true;
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByTestId('recipient-unverified')).toBeNull();
    expect(screen.getByTestId('send-continue')).toBeEnabled();
    jest.useRealTimers();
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
    expect(screen.getByText("Looks like Sam, but isn't.")).toBeOnTheScreen();
    expect(screen.getByTestId('send-continue')).toBeDisabled();
    await fireEvent.press(screen.getByLabelText(/I checked every character/));
    expect(screen.getByTestId('send-continue')).toBeEnabled();
  });

  describe('clipboard check', () => {
    /** Types one character at a time, which is never a paste. */
    async function typeIn(text: string) {
      const input = screen.getByTestId('send-recipient-input');
      for (let end = 1; end <= text.length; end += 1) {
        await fireEvent.changeText(input, text.slice(0, end));
      }
    }

    const copied = '0x2222333333333333333333333333333333332222';
    const pasted = '0x2222444444444444444444444444444444442222';

    function withClipboard(text: string) {
      const wallet = services({ kind: 'unavailable' });
      wallet.platform.readText = () => Promise.resolve(text);
      return wallet;
    }

    it('warns when the pasted address is not the one Vigil copied', async () => {
      const wallet = withClipboard(pasted);
      wallet.clipboard.remember(copied);
      await show(wallet);
      await fireEvent.press(screen.getByText('Paste'));
      await settle();
      expect(screen.getByText(/isn't the one you copied/)).toBeOnTheScreen();
      expect(screen.getByTestId('clipboard-copied')).toBeOnTheScreen();
      expect(screen.getByTestId('clipboard-pasted')).toBeOnTheScreen();
      expect(screen.getByTestId('send-continue')).toBeDisabled();
      await fireEvent.press(screen.getByLabelText(/pasted address is the one I meant/));
      expect(screen.getByTestId('send-continue')).toBeEnabled();
    });

    // The keyboard's own paste menu never goes through the Paste button.
    it('warns on a system paste into the field, not only the Paste button', async () => {
      const wallet = services({ kind: 'unavailable' });
      wallet.clipboard.remember(copied);
      await show(wallet);
      await fireEvent.changeText(screen.getByTestId('send-recipient-input'), pasted);
      await settle();
      expect(screen.getByText(/isn't the one you copied/)).toBeOnTheScreen();
      expect(screen.getByTestId('clipboard-copied')).toBeOnTheScreen();
    });

    it('does not treat typing the last character as a paste', async () => {
      const wallet = services({ kind: 'unavailable' });
      wallet.clipboard.remember(copied);
      await show(wallet);
      await typeIn(pasted);
      await settle();
      expect(screen.queryByTestId('clipboard-copied')).toBeNull();
    });

    it('treats a same-length replacement with an address as a paste', async () => {
      const wallet = services({ kind: 'unavailable' });
      wallet.clipboard.remember(copied);
      await show(wallet);
      const input = screen.getByTestId('send-recipient-input');
      await fireEvent.changeText(input, other);
      await settle();
      await fireEvent.changeText(input, pasted);
      await settle();
      expect(screen.getByText(/isn't the one you copied/)).toBeOnTheScreen();
    });

    it('treats removing one character as typing, not a paste', async () => {
      const wallet = services({ kind: 'unavailable' });
      wallet.clipboard.remember(copied);
      await show(wallet);
      const input = screen.getByTestId('send-recipient-input');
      await typeIn(`${pasted}0`);
      await fireEvent.changeText(input, pasted);
      await settle();
      expect(screen.queryByTestId('clipboard-copied')).toBeNull();
    });

    it('checks Continue against the clipboard and stops on a mismatch', async () => {
      const wallet = withClipboard(pasted);
      wallet.clipboard.remember(copied);
      await show(wallet);
      await typeIn(pasted);
      await settle();
      expect(screen.queryByTestId('clipboard-copied')).toBeNull();
      await fireEvent.press(screen.getByTestId('send-continue'));
      await settle();
      expect(screen.getByTestId('clipboard-copied')).toBeOnTheScreen();
      expect(screen.queryByTestId('send-asset')).toBeNull();
      expect(screen.getByTestId('send-continue')).toBeDisabled();
    });

    it('does not read the clipboard again on Continue after a paste it already checked', async () => {
      const wallet = withClipboard(other);
      const read = jest.spyOn(wallet.platform, 'readText');
      await show(wallet);
      await fireEvent.press(screen.getByText('Paste'));
      await settle();
      expect(read).toHaveBeenCalledTimes(1);
      await fireEvent.press(screen.getByTestId('send-continue'));
      await settle();
      expect(read).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('send-asset')).toBeOnTheScreen();
    });

    it('continues when the clipboard holds something else', async () => {
      const wallet = withClipboard(other);
      wallet.clipboard.remember(copied);
      await show(wallet);
      await typeIn(pasted);
      await settle();
      await fireEvent.press(screen.getByTestId('send-continue'));
      await settle();
      expect(screen.getByTestId('send-asset')).toBeOnTheScreen();
    });

    it('lets the user switch to the copied address', async () => {
      const wallet = withClipboard(pasted);
      wallet.clipboard.remember(copied);
      await show(wallet);
      await fireEvent.press(screen.getByText('Paste'));
      await settle();
      await fireEvent.press(screen.getByTestId('clipboard-use-copied'));
      await settle();
      expect(screen.getByTestId('send-recipient-input').props['value']).toBe(copied);
      expect(screen.queryByTestId('clipboard-copied')).toBeNull();
    });

    it('stays quiet when nothing was copied in Vigil', async () => {
      await show(withClipboard(pasted));
      await fireEvent.press(screen.getByText('Paste'));
      await settle();
      expect(screen.queryByTestId('clipboard-copied')).toBeNull();
    });

    it('stays quiet when the pasted address is the copied one', async () => {
      const wallet = withClipboard(copied);
      wallet.clipboard.remember(copied);
      await show(wallet);
      await fireEvent.press(screen.getByText('Paste'));
      await settle();
      expect(screen.queryByTestId('clipboard-copied')).toBeNull();
    });
  });

  it('closes from the first step and goes back from the later ones', async () => {
    await show(services({ kind: 'unavailable' }));
    expect(screen.getByLabelText('Close')).toBeOnTheScreen();
    await toAmountStep();
    expect(screen.getByLabelText('Back')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Close')).toBeNull();
  });

  describe('hardware Back', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('steps back from the review to the amount to the recipient, then leaves it to the sheet', async () => {
      const pressBack = mockBackButton();
      await show(services({ kind: 'unavailable' }));
      await toAmountStep();
      await toChecks();
      expect(screen.getByTestId('checks-hold')).toBeOnTheScreen();

      let handled = false;
      await act(() => {
        handled = pressBack();
      });
      expect(handled).toBe(true);
      expect(screen.queryByTestId('checks-hold')).toBeNull();
      expect(screen.getByTestId('send-review')).toBeOnTheScreen();
      // What was typed is still there.
      expect(screen.getByTestId('amount-value')).toHaveTextContent('0.5 ETH');

      await act(() => {
        handled = pressBack();
      });
      expect(handled).toBe(true);
      expect(screen.getByTestId('send-recipient-input').props['value']).toBe(other);

      await act(() => {
        handled = pressBack();
      });
      expect(handled).toBe(false);
    });

    it('leaves Back alone while the asset drawer is open so it closes first', async () => {
      const pressBack = mockBackButton();
      await show(services({ kind: 'unavailable' }));
      await toAmountStep();
      await fireEvent.press(screen.getByTestId('send-asset'));
      await settle();
      let handled = false;
      await act(() => {
        handled = pressBack();
      });
      expect(handled).toBe(true);
      await settle();
      expect(screen.getByTestId('send-review')).toBeOnTheScreen();
    });
  });

  it('shows the paying wallet on the review, and above the amount only when there are several', async () => {
    await show(services({ kind: 'unavailable' }));
    expect(screen.queryByTestId('send-from')).toBeNull();
    await toAmountStep();
    expect(screen.queryByTestId('send-from')).toBeNull();
    await toChecks();
    expect(screen.getByText('From')).toBeOnTheScreen();
  });

  it('titles the amount step with who is paid, by short address when there is no name', async () => {
    await show(services({ kind: 'unavailable' }));
    expect(screen.getByText('Send')).toBeOnTheScreen();
    await toAmountStep();
    expect(screen.getByText('Send to 0x1111…1111')).toBeOnTheScreen();
  });

  it('names one of the own vaults as the recipient on the review', async () => {
    const held = vaultOf();
    const vault = fakeVault({
      book: bookOf(
        [pairingOf({ ownerName: 'Cancel test' })],
        [{ ...held, vault: { ...held.vault, chainId: '11155111', safe: other } }],
      ),
    });
    const wallet = { ...services({ kind: 'unavailable' }), vault };
    const withBook = { ...wallet, book: createBookHandle(vault) };
    await withBook.book.refresh();
    await show(withBook);
    await toAmountStep();
    expect(screen.getByRole('header', { name: 'Send to Cancel test' })).toBeOnTheScreen();
    await toChecks();
    expect(screen.getByText(/to Cancel test \u00b7 0x1111/)).toBeOnTheScreen();
  });

  it('names the asset and the network in the pill above the amount', async () => {
    await show(services({ kind: 'unavailable' }));
    await toAmountStep();
    expect(screen.getByLabelText('Choose asset, ETH on Sepolia')).toBeOnTheScreen();
  });

  it('keeps Review off for an amount over the balance', async () => {
    await show(services({ kind: 'unavailable' }));
    await toAmountStep();
    await settle();
    await typeAmount('5');
    expect(screen.getByText(/More than you can send\. The most is .*\./)).toBeOnTheScreen();
    expect(screen.getByTestId('send-review')).toBeDisabled();
  });

  it('sends through the signer and reports the hash', async () => {
    const wallet = services({ kind: 'signed', rawTransaction: '0x02' });
    const onSent = await show(wallet);
    await toAmountStep();
    await settle();
    await toChecks();
    expect(screen.getByText('You send')).toBeOnTheScreen();
    expect(wallet.signer.requests).toHaveLength(0);
    await confirmHold('checks-hold');
    await settle();
    expect(wallet.signer.requests).toHaveLength(1);
    expect(wallet.signer.requests[0]?.chainId).toBe(11155111);
    expect(screen.getByText('On its way')).toBeOnTheScreen();
    // The island (iOS) or snackbar (Android) says who was paid and how much, as the design does.
    expect(screen.getByTestId('toast')).toBeOnTheScreen();
    expect(
      within(screen.getByTestId('toast')).getByText(/0\.5 ETH/, { includeHiddenElements: true }),
    ).toBeOnTheScreen();
    expect(onSent).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('sent-done'));
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(onSent).toHaveBeenLastCalledWith(
      expect.objectContaining({ amount: '0.5 ETH', to: '0x1111…1111' }),
    );
    expect(wallet.persona.get().sent).toHaveLength(1);
  });

  it('copies the explorer link of the sent transaction', async () => {
    const wallet = services({ kind: 'signed', rawTransaction: '0x02' });
    const copyText = jest.spyOn(wallet.platform, 'copyText').mockResolvedValue();
    await show(wallet);
    await toAmountStep();
    await settle();
    await toChecks();
    await confirmHold('checks-hold');
    await settle();
    await fireEvent.press(screen.getByTestId('sent-copy-link'));
    expect(copyText).toHaveBeenCalledWith(
      expect.stringMatching(/^https:\/\/.+\/tx\/0x[0-9a-f]{64}$/),
    );
  });

  it('turns On its way into Confirmed with the block once the receipt shows', async () => {
    const wallet = services(
      { kind: 'signed', rawTransaction: '0x02' },
      { status: 'success', blockNumber: 24_881_302n, feePaid: 3_100_000_000_000n },
    );
    await show(wallet);
    await toAmountStep();
    await settle();
    await toChecks();
    await confirmHold('checks-hold');
    await settle();
    expect(
      await screen.findByText(/^Block 24,881,302 \u00b7 took \d+ seconds?$/),
    ).toBeOnTheScreen();
    expect(screen.getByText('0.0000031 ETH')).toBeOnTheScreen();
  });

  it('asks for a hold, never a tap, when the simulation could not answer', async () => {
    const wallet = services({ kind: 'signed', rawTransaction: '0x02' });
    wallet.backend = {
      ...wallet.backend,
      verdict: () => Promise.resolve({ ok: false, reason: 'timeout' }),
    };
    await show(wallet);
    await toAmountStep();
    await settle();
    await toChecks();
    expect(screen.getByText("Couldn't check this transaction")).toBeOnTheScreen();
    expect(screen.getByTestId('checks-hold')).toBeOnTheScreen();
    expect(screen.getByText('Hold to sign anyway')).toBeOnTheScreen();
  });

  it('lists recent recipients from sends already made', async () => {
    const wallet = services({ kind: 'unavailable' });
    wallet.persona.set((data) => ({
      ...data,
      sent: [
        {
          hash: '0x01',
          chainId: 11155111,
          from: testAccount.address,
          to: other,
          recipientName: null,
          token: null,
          amount: 1n,
          symbol: 'ETH',
          decimals: 18,
          nonce: 0,
          rawTransaction: '0x02',
          sentAtMs: 1,
          kind: 'send',
          replaces: null,
          status: 'confirmed',
          feePaid: null,
          maxFeePerGas: 1n,
          maxPriorityFeePerGas: 1n,
          gasLimit: 21_000n,
          l1FeeBuffer: 0n,
        },
      ],
    }));
    await show(wallet);
    expect(screen.getByLabelText('Recent recipients')).toBeOnTheScreen();
    expect(screen.getByText('0x1111\u20261111')).toBeOnTheScreen();
  });

  it('never reads the clipboard when a recent recipient is picked', async () => {
    const wallet = services({ kind: 'unavailable' });
    wallet.persona.set((data) => ({
      ...data,
      sent: [
        {
          hash: '0x01',
          chainId: 11155111,
          from: testAccount.address,
          to: other,
          recipientName: null,
          token: null,
          amount: 1n,
          symbol: 'ETH',
          decimals: 18,
          nonce: 0,
          rawTransaction: '0x02',
          sentAtMs: 1,
          kind: 'send',
          replaces: null,
          status: 'confirmed',
          feePaid: null,
          maxFeePerGas: 1n,
          maxPriorityFeePerGas: 1n,
          gasLimit: 21_000n,
          l1FeeBuffer: 0n,
        },
      ],
    }));
    const read = jest.spyOn(wallet.platform, 'readText');
    await show(wallet);
    await fireEvent.press(screen.getByTestId(`recent-${other}`));
    await settle();
    expect(screen.getByTestId('send-asset')).toBeOnTheScreen();
    expect(read).not.toHaveBeenCalled();
  });

  it('says so when the build has no signer', async () => {
    const wallet = services({ kind: 'unavailable' });
    const onSent = await show(wallet);
    await toAmountStep();
    await settle();
    await toChecks();
    await confirmHold('checks-hold');
    await settle();
    expect(screen.getByText("Couldn't sign. Nothing was sent. Try again.")).toBeOnTheScreen();
    expect(onSent).not.toHaveBeenCalled();
  });

  it('explains the most severe reason when the core blocks the send', async () => {
    const wallet = services({
      kind: 'blocked',
      reasons: ['intent_unsure', 'implementation_changed'],
    });
    await show(wallet);
    await toAmountStep();
    await settle();
    await toChecks();
    await confirmHold('checks-hold');
    await settle();
    expect(screen.getByTestId('checks-blocked')).toBeOnTheScreen();
    expect(screen.getByText(/Its code was swapped after Vigil checked it/)).toBeOnTheScreen();
    expect(screen.queryByTestId('checks-hold')).toBeNull();
  });

  it('keeps the user on the checks screen when they cancel in the sheet', async () => {
    const wallet = services({ kind: 'cancelled' });
    const onSent = await show(wallet);
    await toAmountStep();
    await settle();
    await toChecks();
    await confirmHold('checks-hold');
    await settle();
    expect(onSent).not.toHaveBeenCalled();
    expect(screen.getByTestId('checks-hold')).toBeEnabled();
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
    await typeAmount('0.5');
    expect(screen.getAllByText('Connect to the internet to send.').length).toBeGreaterThan(0);
    expect(screen.getByTestId('send-review')).toBeDisabled();
  });

  describe('contacts', () => {
    beforeEach(() => {
      mockReducedMotion = true;
    });
    afterEach(() => {
      mockReducedMotion = false;
    });

    const mom = '0x3Bd2F0a91c77E4b2D10e8aC5b6F4D2e9a01d19aC';
    const sam = '0x1111111111111111111111111111111111111111';

    function withMom() {
      const wallet = services({ kind: 'signed', rawTransaction: '0x02' });
      wallet.persona.set((data) => ({
        ...data,
        contacts: [{ name: 'Mom', address: mom, note: 'home' }],
      }));
      return wallet;
    }

    /** Sends to `other` and stops on the success page. */
    async function sendTo(wallet: ReturnType<typeof services>, recipient = other) {
      await show(wallet);
      await fireEvent.changeText(screen.getByTestId('send-recipient-input'), recipient);
      await settle();
      // Someone already saved moves on by themselves.
      const next = screen.queryByTestId('send-continue');
      if (next !== null) await fireEvent.press(next);
      await settle();
      await toChecks();
      await confirmHold('checks-hold');
      await settle();
    }

    it('saves the recipient from the success page and says so', async () => {
      const wallet = services({ kind: 'signed', rawTransaction: '0x02' });
      await sendTo(wallet);
      await fireEvent.press(screen.getByRole('button', { name: 'Save as contact' }));
      await fireEvent.changeText(screen.getByLabelText('Name'), '  Coinbase deposit 2 ');
      await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
      expect(wallet.persona.get().contacts).toEqual([
        { name: 'Coinbase deposit 2', address: other },
      ]);
      expect(screen.getByRole('button', { name: 'Saved as Coinbase deposit 2' })).toBeDisabled();
      expect(within(screen.getByTestId('toast')).getByText('Contact saved')).toBeOnTheScreen();
    });

    it('offers nothing on the success page for someone already saved', async () => {
      const wallet = services({ kind: 'signed', rawTransaction: '0x02' });
      wallet.persona.set((data) => ({ ...data, contacts: [{ name: 'Sam', address: sam }] }));
      await sendTo(wallet);
      expect(screen.queryByText('Save as contact')).toBeNull();
    });

    it('holds a look-alike of a saved contact until the person holds to save', async () => {
      const wallet = services({ kind: 'signed', rawTransaction: '0x02' });
      wallet.persona.set((data) => ({ ...data, contacts: [{ name: 'Sam', address: sam }] }));
      await show(wallet);
      await fireEvent.changeText(
        screen.getByTestId('send-recipient-input'),
        '0x1111222222222222222222222222222222221111',
      );
      await settle();
      await fireEvent.press(screen.getByLabelText(/I checked every character/));
      await fireEvent.press(screen.getByTestId('send-continue'));
      await settle();
      await toChecks();
      await confirmHold('checks-hold');
      await settle();
      await fireEvent.press(screen.getByRole('button', { name: 'Save as contact' }));
      expect(screen.getByText("Looks like Sam, but isn't.")).toBeOnTheScreen();
      await fireEvent.changeText(screen.getByLabelText('Name'), 'Fake Sam');
      await confirmHold('contact-hold');
      expect(wallet.persona.get().contacts.map((entry) => entry.name)).toEqual(['Sam', 'Fake Sam']);
    });

    it('edits a contact from Edit on the address book header', async () => {
      const wallet = withMom();
      await show(wallet);
      await fireEvent.press(screen.getByRole('button', { name: 'Edit' }));
      await fireEvent.press(screen.getByText('Mom'));
      expect(screen.getByText('Edit contact')).toBeOnTheScreen();
      await fireEvent.changeText(screen.getByLabelText('Name'), 'Mum');
      await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
      expect(wallet.persona.get().contacts).toEqual([{ name: 'Mum', address: mom, note: 'home' }]);
      expect(within(screen.getByTestId('toast')).getByText('Contact saved')).toBeOnTheScreen();
    });

    it('opens the same sheet on a long press', async () => {
      await show(withMom());
      await fireEvent(screen.getByTestId(`contact-${mom}`), 'longPress');
      expect(screen.getByText('Edit contact')).toBeOnTheScreen();
    });

    it('asks before removing, then removes and says so', async () => {
      const wallet = withMom();
      await show(wallet);
      await fireEvent(screen.getByTestId(`contact-${mom}`), 'longPress');
      await fireEvent.press(screen.getByRole('button', { name: 'Remove contact' }));
      expect(screen.getByText('Remove Mom?')).toBeOnTheScreen();
      expect(
        screen.getByText(
          'Mom leaves your address book. Nothing is sent, and your past sends stay in Activity.',
        ),
      ).toBeOnTheScreen();
      expect(wallet.persona.get().contacts).toHaveLength(1);
      await fireEvent.press(screen.getByRole('button', { name: 'Remove' }));
      expect(wallet.persona.get().contacts).toEqual([]);
      expect(within(screen.getByTestId('toast')).getByText('Contact removed')).toBeOnTheScreen();
    });

    it('keeps the contact when the removal is cancelled', async () => {
      const wallet = withMom();
      await show(wallet);
      await fireEvent(screen.getByTestId(`contact-${mom}`), 'longPress');
      await fireEvent.press(screen.getByRole('button', { name: 'Remove contact' }));
      await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
      expect(wallet.persona.get().contacts).toHaveLength(1);
    });
  });
  describe('screen capture', () => {
    it('is blocked on the review, where the hold to sign button is, and open elsewhere', async () => {
      const pressBack = mockBackButton();
      const vault = fakeVault();
      const wallet = { ...services({ kind: 'unavailable' }), vault };
      await show(wallet);
      await toAmountStep();
      expect(vault.calls).not.toContain('setScreenSecure:true');
      await toChecks();
      expect(vault.calls).toContain('setScreenSecure:true');
      await act(() => {
        pressBack();
      });
      expect(vault.calls).toContain('setScreenSecure:false');
    });
  });
});
