import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { decodeFunctionData, erc20Abi, getAddress, isHex, parseTransaction, type Hex } from 'viem';

import { ownerBook, safeA } from '../../../test/fakes/adapter';
import { fakeReader } from '../../../test/fakes/reader';
import { fakeSigner } from '../../../test/fakes/signer';
import { accessWith, testAccount, testServices } from '../../../test/fakes/services';
import type { SupportedChain } from '../../chains/chains';
import { listedTokensFor } from '../../tokens/lists';
import { WalletProvider } from '../../wallet/context';
import type { WalletServices } from '../../wallet/services';
import { SendScreen } from './SendScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const other = '0x1111111111111111111111111111111111111111';
const sepolia = 11155111;
const baseSepolia = 84532;
const ether = 10n ** 18n;
const head = { number: 100n, timestamp: 1000n, baseFeePerGas: 10n };
const listedUsdc = listedTokensFor(sepolia).find((token) => token.symbol === 'USDC');
if (listedUsdc === undefined) throw new Error('the testnet list needs USDC on Sepolia');
const usdc = listedUsdc;

/** Lets a test hold an answer back and release it when it chooses. */
function deferred<T>() {
  let release: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

interface Gates {
  /** Which gate the next recipient code read waits on, by number; 0 means no wait. */
  code: number;
  codeGates: Map<number, ReturnType<typeof deferred<Hex>>>;
  nonce: ReturnType<typeof deferred<number>> | null;
}

function build(gates: Gates) {
  const node = (url: string) =>
    fakeReader(url, {
      head: () => Promise.resolve(head),
      balance: () => Promise.resolve(ether),
      // The wallet holds 5 USDC on Sepolia and no other token anywhere.
      tokenBalances: (_owner, tokens) =>
        Promise.resolve(
          tokens.map((token) =>
            token.toLowerCase() === usdc.address.toLowerCase() ? 5_000_000n : 0n,
          ),
        ),
      code: () => {
        const gate = gates.codeGates.get(gates.code);
        return gate === undefined ? Promise.resolve('0x') : gate.promise;
      },
      transactionCount: () => (gates.nonce === null ? Promise.resolve(3) : gates.nonce.promise),
      priorityFee: () => Promise.resolve(2n),
      broadcast: (raw) => Promise.resolve(raw),
      estimateGas: () => Promise.resolve(60_000n),
      l1Fee: () => Promise.resolve(0n),
    });
  const base = testServices({ access: accessWith([node('a'), node('b')]) });
  const asked: number[] = [];
  const access = {
    ...base.access,
    signingPair: (chain: SupportedChain) => {
      asked.push(chain.id);
      return base.access.signingPair(chain);
    },
  };
  const signer = fakeSigner({ kind: 'unavailable' }, [testAccount]);
  const services: WalletServices = { ...base, access, signer };
  return { services, asked };
}

function newGates(): Gates {
  return { code: 0, codeGates: new Map(), nonce: null };
}

async function show(services: WalletServices) {
  await render(
    <WalletProvider services={services}>
      <SendScreen
        account={{ ...testAccount, name: 'Account 1' }}
        onScan={() => undefined}
        onClose={() => undefined}
        onSent={() => undefined}
      />
    </WalletProvider>,
  );
}

function shownHex(pattern: RegExp): Hex {
  const text: unknown = screen.getByText(pattern).props['children'];
  if (typeof text !== 'string' || !isHex(text)) throw new Error('not hex');
  return text;
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

async function toAmountStep() {
  await fireEvent.changeText(screen.getByTestId('send-recipient-input'), other);
  await settle();
  await fireEvent.press(screen.getByTestId('send-continue'));
  await settle();
  await settle();
}

async function typeAmount(text: string) {
  for (const key of text) {
    await fireEvent.press(
      screen.getByRole('button', { name: key === '.' ? 'Decimal point' : key }),
    );
  }
}

async function pick(rowId: string) {
  await fireEvent.press(screen.getByTestId('send-asset'));
  await settle();
  await fireEvent.press(screen.getByTestId('asset-chip-all'));
  await fireEvent.press(screen.getByTestId(`asset-row-${rowId}`));
  await settle();
}

const usdcRow = `${String(sepolia)}:${usdc.address}`;
const baseEth = `${String(baseSepolia)}:native`;
const baseUsdc = listedTokensFor(baseSepolia).find((token) => token.symbol === 'USDC');

describe('Send with a choice of asset and network', () => {
  it('lists what is held first with balances, and the rest as none', async () => {
    await show(build(newGates()).services);
    await toAmountStep();
    await fireEvent.press(screen.getByTestId('send-asset'));
    await settle();
    // It opens on the current network, because that is where something is held.
    expect(screen.getByTestId(`asset-chip-${String(sepolia)}`)).toBeSelected();
    await fireEvent.press(screen.getByTestId('asset-chip-all'));
    expect(screen.getByText('Send which asset?')).toBeOnTheScreen();
    expect(screen.getByText('Your assets')).toBeOnTheScreen();
    expect(screen.getByTestId(`asset-row-${usdcRow}`)).toBeOnTheScreen();
    expect(screen.getByText('5.00 USDC')).toBeOnTheScreen();
    const none = screen.getByTestId(`asset-row-${String(baseSepolia)}:${baseUsdc?.address ?? ''}`);
    expect(none).toBeDisabled();
  });

  it('does not select an asset the wallet does not hold', async () => {
    await show(build(newGates()).services);
    await toAmountStep();
    await fireEvent.press(screen.getByTestId('send-asset'));
    await settle();
    await fireEvent.press(screen.getByTestId('asset-chip-all'));
    await fireEvent.press(
      screen.getByTestId(`asset-row-${String(baseSepolia)}:${baseUsdc?.address ?? ''}`),
    );
    expect(screen.getByText(/^You have no USDC on Base Sepolia\./)).toBeOnTheScreen();
    expect(screen.getByLabelText('Choose asset, ETH on Sepolia')).toBeOnTheScreen();
  });

  it('moves the payment to the picked network without changing the wallet active network', async () => {
    const { services, asked } = build(newGates());
    const before = services.settings.get();
    await show(services);
    await toAmountStep();
    asked.length = 0;
    await pick(baseEth);
    expect(screen.getByLabelText('Choose asset, ETH on Base Sepolia')).toBeOnTheScreen();
    expect(services.settings.get()).toBe(before);
    // The fee is estimated on the picked network.
    expect(asked).toContain(baseSepolia);
  });

  it("sends to the persona's own vault only on the vault's network", async () => {
    const { services } = build(newGates());
    services.book.store.set({ status: 'ok', book: ownerBook });
    await show(services);
    await fireEvent.changeText(screen.getByTestId('send-recipient-input'), safeA);
    await settle();
    await settle();
    await fireEvent.press(screen.getByTestId('send-continue'));
    await settle();
    await settle();
    expect(screen.getByLabelText('Choose asset, ETH on Base Sepolia')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('send-asset'));
    await settle();
    await fireEvent.press(screen.getByTestId('asset-chip-all'));
    expect(screen.queryByTestId(`asset-row-${usdcRow}`)).toBeNull();
    expect(screen.queryByTestId(`asset-row-${String(sepolia)}:native`)).toBeNull();
    expect(screen.getByTestId(`asset-row-${baseEth}`)).toBeOnTheScreen();
  });

  it('clears the amount when the asset changes', async () => {
    await show(build(newGates()).services);
    await toAmountStep();
    await typeAmount('0.5');
    await pick(usdcRow);
    expect(screen.queryByText('0.5')).toBeNull();
    expect(screen.getByLabelText('Choose asset, USDC on Sepolia')).toBeOnTheScreen();
  });

  it('keeps Review off until the recipient is checked for the new asset', async () => {
    const gates = newGates();
    await show(build(gates).services);
    await toAmountStep();
    gates.code = 1;
    const gate = deferred<Hex>();
    gates.codeGates.set(1, gate);
    await pick(usdcRow);
    await typeAmount('0.5');
    expect(screen.getByTestId('send-review')).toBeDisabled();
    expect(screen.getByText('Checking the recipient on this network...')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('send-review'));
    await settle();
    expect(screen.queryByTestId('checks-card')).toBeNull();

    await act(async () => {
      gate.release('0x');
      await Promise.resolve();
    });
    await settle();
    expect(screen.getByTestId('send-review')).toBeEnabled();
  });

  it('drops a recipient check that finishes after the asset was switched again', async () => {
    const gates = newGates();
    await show(build(gates).services);
    await toAmountStep();
    const first = deferred<Hex>();
    const second = deferred<Hex>();
    gates.codeGates.set(1, first);
    gates.codeGates.set(2, second);
    gates.code = 1;
    await pick(usdcRow);
    gates.code = 2;
    await pick(baseEth);
    await typeAmount('0.5');
    // The newest check finishes first, then the abandoned one arrives late.
    await act(async () => {
      second.release('0x');
      await Promise.resolve();
    });
    await settle();
    await act(async () => {
      first.release('0xdeadbeef');
      await Promise.resolve();
    });
    await settle();
    expect(screen.getByTestId('send-review')).toBeEnabled();
    await fireEvent.press(screen.getByTestId('send-review'));
    await settle();
    await fireEvent.press(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByText(String(baseSepolia))).toBeOnTheScreen();
    expect(screen.getAllByText('Base Sepolia').length).toBeGreaterThan(0);
  });

  it('discards a review that was being prepared when the asset changed', async () => {
    const gates = newGates();
    await show(build(gates).services);
    await toAmountStep();
    await typeAmount('0.5');
    gates.nonce = deferred<number>();
    await fireEvent.press(screen.getByTestId('send-review'));
    await settle();
    await pick(baseEth);
    await act(async () => {
      gates.nonce?.release(3);
      await Promise.resolve();
    });
    await settle();
    // The review for the old asset never reaches the screen.
    expect(screen.queryByTestId('checks-card')).toBeNull();
    expect(screen.getByLabelText('Choose asset, ETH on Base Sepolia')).toBeOnTheScreen();
    expect(screen.getByTestId('send-review')).toBeDisabled();
  });

  it('builds the transfer for the listed token on the picked network', async () => {
    await show(build(newGates()).services);
    await toAmountStep();
    await pick(usdcRow);
    await typeAmount('0.5');
    await fireEvent.press(screen.getByTestId('send-review'));
    await settle();
    await fireEvent.press(screen.getByRole('button', { name: 'Details' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Technical data' }));
    const raw = shownHex(/^0x[0-9a-f]{120,}$/u);
    const tx = parseTransaction(raw);
    expect(tx.chainId).toBe(sepolia);
    expect(getAddress(tx.to ?? '0x')).toBe(usdc.address);
    expect(tx.value ?? 0n).toBe(0n);
    const call = decodeFunctionData({ abi: erc20Abi, data: tx.data ?? '0x' });
    expect(call.functionName).toBe('transfer');
    expect(call.args).toEqual([getAddress(other), 500_000n]);
  });

  it('still sends the native coin straight to the recipient', async () => {
    await show(build(newGates()).services);
    await toAmountStep();
    await typeAmount('0.5');
    await fireEvent.press(screen.getByTestId('send-review'));
    await settle();
    await fireEvent.press(screen.getByRole('button', { name: 'Details' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Technical data' }));
    const raw = shownHex(/^0x[0-9a-f]{60,}$/u);
    const tx = parseTransaction(raw);
    expect(tx.chainId).toBe(sepolia);
    expect(getAddress(tx.to ?? '0x')).toBe(getAddress(other));
    expect(tx.value).toBe(ether / 2n);
    expect(tx.data ?? '0x').toBe('0x');
  });
});
