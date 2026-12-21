import { act, fireEvent, render, screen } from '@testing-library/react-native';

import type {
  AddWalletResult,
  CheckWalletNameResult,
  ImportHandle,
  ImportKeyBeginResult,
  ImportKeyCommitResult,
  Wallet,
} from '../../../modules/signer';
import { mockBackButton } from '../../../test/backButton';
import { accessWith, testServices } from '../../../test/fakes/services';
import { fakeReader } from '../../../test/fakes/reader';
import { walletIdOf } from '../../../test/fakes/wallets';
import { addWalletCopy } from '../../copy/addWallet';
import { WalletProvider } from '../context';
import type { WalletOps } from '../addWallet';
import { resolveName } from '../../send/ens';
import { nameCheckDelayMs } from '../useWalletName';
import { Text } from 'react-native';

import { AddWalletSheet, type AddWalletSheetProps } from './AddWalletSheet';

jest.mock('../../send/ens', () => ({
  resolveName: jest.fn(),
}));
const mockedResolve = jest.mocked(resolveName);

const main: Wallet = {
  id: walletIdOf(1),
  kind: 'derived',
  name: 'Main',
  address: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  canSign: true,
  ownsVault: false,
  accountIndex: 0,
};
const added: Wallet = { ...main, id: walletIdOf(2), name: 'Wallet 2', accountIndex: 1 };
const handle = 'handle-1' as ImportHandle;
const watched = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';

function ops(overrides: Partial<WalletOps> = {}): WalletOps {
  return {
    checkName: jest.fn((name: string): Promise<CheckWalletNameResult> =>
      Promise.resolve({ status: 'ok', name: name.trim() }),
    ),
    add: jest.fn((): Promise<AddWalletResult> =>
      Promise.resolve({ status: 'added', wallet: added }),
    ),
    addWatch: jest.fn((): Promise<AddWalletResult> =>
      Promise.resolve({ status: 'added', wallet: added }),
    ),
    importBegin: jest.fn((): Promise<ImportKeyBeginResult> =>
      Promise.resolve({ status: 'ready', handle, address: watched }),
    ),
    importCommit: jest.fn((): Promise<ImportKeyCommitResult> =>
      Promise.resolve({ status: 'added', wallet: added }),
    ),
    importDiscard: jest.fn(() => Promise.resolve()),
    rename: jest.fn(() => Promise.resolve({ status: 'renamed' } as const)),
    remove: jest.fn(() => Promise.resolve('removed' as const)),
    ...overrides,
  };
}

async function show(props: Partial<AddWalletSheetProps> = {}, walletOps: WalletOps = ops()) {
  const onClose = jest.fn();
  const onAdded = jest.fn();
  const services = testServices({
    access: accessWith([
      fakeReader('a', { code: () => Promise.resolve('0x') }),
      fakeReader('b', { code: () => Promise.resolve('0x') }),
    ]),
  });
  await render(
    <WalletProvider services={services}>
      <AddWalletSheet
        visible
        wallets={[main]}
        limit={8}
        keysExhausted={false}
        onClose={onClose}
        onAdded={onAdded}
        ops={walletOps}
        {...props}
      />
    </WalletProvider>,
  );
  return { onClose, onAdded, walletOps };
}

async function settle() {
  await act(() => {
    jest.advanceTimersByTime(nameCheckDelayMs + 10);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('AddWalletSheet chooser', () => {
  it('offers the three ways with their lines', async () => {
    await show();
    expect(screen.getByText('New wallet')).toBeOnTheScreen();
    expect(screen.getByText('Watch an address')).toBeOnTheScreen();
    expect(screen.getByText('Import a private key')).toBeOnTheScreen();
    expect(screen.getByText(addWalletCopy.rows.watch.line)).toBeOnTheScreen();
  });

  it('disables every row and says why at the limit', async () => {
    await show({ limit: 1 });
    expect(screen.getByText(addWalletCopy.full.title(1))).toBeOnTheScreen();
    for (const key of ['create', 'watch', 'import']) {
      expect(screen.getByTestId(`add-${key}`)).toBeDisabled();
    }
  });

  it('disables only the new wallet row when the phrase has no more keys', async () => {
    await show({ keysExhausted: true });
    expect(screen.getByText(addWalletCopy.keysExhausted)).toBeOnTheScreen();
    expect(screen.getByTestId('add-create')).toBeDisabled();
    expect(screen.getByTestId('add-watch')).toBeEnabled();
    expect(screen.getByTestId('add-import')).toBeEnabled();
  });
});

describe('new wallet', () => {
  it('suggests the smallest free name, keeps Add off until the signer says ok, then adds the checked name', async () => {
    const { onAdded, walletOps } = await show();
    await fireEvent.press(screen.getByTestId('add-create'));
    expect(screen.getByDisplayValue('Wallet 2')).toBeOnTheScreen();
    expect(screen.getByText(addWalletCopy.name.helper)).toBeOnTheScreen();
    expect(screen.getByTestId('add-submit')).toBeDisabled();
    await settle();
    expect(walletOps.checkName).toHaveBeenCalledWith('Wallet 2', null);
    await fireEvent.press(screen.getByTestId('add-submit'));
    expect(walletOps.add).toHaveBeenCalledWith('Wallet 2');
    expect(onAdded).toHaveBeenCalledWith(added, 'Wallet added');
  });

  it("shows the signer's refusal under the field and keeps Add off", async () => {
    const walletOps = ops({
      checkName: jest.fn(() => Promise.resolve({ status: 'name_taken' } as const)),
    });
    await show({}, walletOps);
    await fireEvent.press(screen.getByTestId('add-create'));
    await settle();
    expect(
      screen.getByText('You already have a wallet called Wallet 2. Choose another name.'),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('add-submit')).toBeDisabled();
  });

  it('shows a refused add inline and stays on the step', async () => {
    const walletOps = ops({ add: jest.fn(() => Promise.resolve({ status: 'failed' } as const)) });
    const { onAdded } = await show({}, walletOps);
    await fireEvent.press(screen.getByTestId('add-create'));
    await settle();
    await fireEvent.press(screen.getByTestId('add-submit'));
    expect(await screen.findByText(addWalletCopy.failed)).toBeOnTheScreen();
    expect(onAdded).not.toHaveBeenCalled();
  });

  it('closes without a word when the signer is locked', async () => {
    const walletOps = ops({ add: jest.fn(() => Promise.resolve({ status: 'locked' } as const)) });
    const { onClose } = await show({}, walletOps);
    await fireEvent.press(screen.getByTestId('add-create'));
    await settle();
    await fireEvent.press(screen.getByTestId('add-submit'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('adds one wallet on a double tap', async () => {
    let finish: (value: AddWalletResult) => void = () => undefined;
    const walletOps = ops({
      add: jest.fn(
        () =>
          new Promise<AddWalletResult>((resolve) => {
            finish = resolve;
          }),
      ),
    });
    await show({}, walletOps);
    await fireEvent.press(screen.getByTestId('add-create'));
    await settle();
    await fireEvent.press(screen.getByTestId('add-submit'));
    await fireEvent.press(screen.getByTestId('add-submit'));
    expect(walletOps.add).toHaveBeenCalledTimes(1);
    await act(() => {
      finish({ status: 'added', wallet: added });
    });
  });
});

describe('watch an address', () => {
  async function toCheck() {
    const shown = await show();
    await fireEvent.press(screen.getByTestId('add-watch'));
    await fireEvent.changeText(screen.getByTestId('watch-address'), watched);
    await act(async () => {
      await Promise.resolve();
    });
    return shown;
  }

  it('keeps Continue off until the address is valid, then checks it in groups of four', async () => {
    await show();
    await fireEvent.press(screen.getByTestId('add-watch'));
    expect(screen.getByTestId('watch-continue')).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId('watch-address'), '0x123 not an address');
    expect(screen.getByText(addWalletCopy.watch.invalid)).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByTestId('watch-address'), watched);
    await act(async () => {
      await Promise.resolve();
    });
    await fireEvent.press(screen.getByTestId('watch-continue'));
    expect(screen.getByText(addWalletCopy.watch.checkTitle)).toBeOnTheScreen();
    expect(screen.getByTestId('watch-address-full')).toBeOnTheScreen();
    expect(screen.getByText(addWalletCopy.watch.cannotSend)).toBeOnTheScreen();
    expect(screen.getByDisplayValue('Watched 1')).toBeOnTheScreen();
  });

  it('watches the address under the checked name and says so', async () => {
    const { onAdded, walletOps } = await toCheck();
    await fireEvent.press(screen.getByTestId('watch-continue'));
    await settle();
    await fireEvent.press(screen.getByTestId('add-submit'));
    expect(walletOps.addWatch).toHaveBeenCalledWith(watched, 'Watched 1');
    expect(onAdded).toHaveBeenCalledWith(added, 'Watching Wallet 2');
  });

  it('says a typed name was resolved just now, in plain words the name cannot change', async () => {
    mockedResolve.mockResolvedValue({
      kind: 'resolved',
      address: watched,
      name: 'vitalik.eth',
      chainRecordMissing: false,
    });
    await show();
    await fireEvent.press(screen.getByTestId('add-watch'));
    await fireEvent.changeText(screen.getByTestId('watch-address'), 'vitalik.eth');
    await act(async () => {
      await Promise.resolve();
    });
    await fireEvent.press(screen.getByTestId('watch-continue'));
    expect(screen.getByTestId('watch-resolved')).toHaveTextContent(
      addWalletCopy.watch.resolved('vitalik.eth'),
    );
    expect(screen.getByDisplayValue('vitalik.eth')).toBeOnTheScreen();
  });

  it('offers scanning only when the host brings a camera', async () => {
    await show();
    await fireEvent.press(screen.getByTestId('add-watch'));
    expect(screen.queryByTestId('watch-scan')).toBeNull();
  });

  it('opens the scan step, fills the address and returns to the field', async () => {
    await show({
      renderScanner: ({ onAddress }) => (
        <Text
          testID="fake-scanner"
          onPress={() => {
            onAddress(watched);
          }}
        >
          scanner
        </Text>
      ),
    });
    await fireEvent.press(screen.getByTestId('add-watch'));
    await fireEvent.press(screen.getByTestId('watch-scan'));
    expect(screen.getByText(addWalletCopy.watch.scanTitle)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('fake-scanner'));
    expect(screen.getByTestId('watch-address')).toHaveDisplayValue(watched);
  });

  it.each([
    ['address_taken', "That's already one of your wallets."],
    ['own_address', addWalletCopy.watch.ownAddress],
  ] as const)('answers %s in one sentence', async (status, sentence) => {
    const walletOps = ops({ addWatch: jest.fn(() => Promise.resolve({ status })) });
    await show({}, walletOps);
    await fireEvent.press(screen.getByTestId('add-watch'));
    await fireEvent.changeText(screen.getByTestId('watch-address'), watched);
    await act(async () => {
      await Promise.resolve();
    });
    await fireEvent.press(screen.getByTestId('watch-continue'));
    await settle();
    await fireEvent.press(screen.getByTestId('add-submit'));
    expect(await screen.findByText(sentence)).toBeOnTheScreen();
  });
});

describe('import a private key', () => {
  it('warns first, opens the native window on Continue and names the wallet after the key is entered', async () => {
    const { onAdded, walletOps } = await show();
    await fireEvent.press(screen.getByTestId('add-import'));
    expect(screen.getByText(addWalletCopy.import.notCovered)).toBeOnTheScreen();
    expect(walletOps.importBegin).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('import-continue'));
    expect(await screen.findByDisplayValue('Imported 1')).toBeOnTheScreen();
    expect(screen.getByTestId('import-address')).toBeOnTheScreen();
    await settle();
    await fireEvent.press(screen.getByTestId('add-submit'));
    expect(walletOps.importCommit).toHaveBeenCalledWith(handle, 'Imported 1');
    expect(onAdded).toHaveBeenCalledWith(added, 'Wallet imported');
  });

  it.each([
    ['invalid', addWalletCopy.import.invalid],
    ['key_held', addWalletCopy.import.keyHeld],
    ['watch_exists', addWalletCopy.import.watchExists],
    ['failed', addWalletCopy.import.failed],
  ] as const)('answers %s from one set of words and stays on the warning', async (status, text) => {
    const walletOps = ops({ importBegin: jest.fn(() => Promise.resolve({ status })) });
    await show({}, walletOps);
    await fireEvent.press(screen.getByTestId('add-import'));
    await fireEvent.press(screen.getByTestId('import-continue'));
    expect(await screen.findByText(text)).toBeOnTheScreen();
  });

  it('returns to the warning with no message when the person cancels the native window', async () => {
    const walletOps = ops({
      importBegin: jest.fn(() => Promise.resolve({ status: 'cancelled' } as const)),
    });
    await show({}, walletOps);
    await fireEvent.press(screen.getByTestId('add-import'));
    await fireEvent.press(screen.getByTestId('import-continue'));
    expect(screen.queryByTestId('import-notice')).toBeNull();
    expect(screen.getByTestId('import-continue')).toBeOnTheScreen();
  });

  it('forgets the key and says so when the handle expired', async () => {
    const walletOps = ops({
      importCommit: jest.fn(() => Promise.resolve({ status: 'expired' } as const)),
    });
    await show({}, walletOps);
    await fireEvent.press(screen.getByTestId('add-import'));
    await fireEvent.press(screen.getByTestId('import-continue'));
    await screen.findByDisplayValue('Imported 1');
    await settle();
    await fireEvent.press(screen.getByTestId('add-submit'));
    expect(await screen.findByText(addWalletCopy.import.expired)).toBeOnTheScreen();
    expect(screen.getByTestId('import-continue')).toBeOnTheScreen();
  });

  it('keeps the key in memory when only the name was refused', async () => {
    const walletOps = ops({
      importCommit: jest.fn(() => Promise.resolve({ status: 'name_taken' } as const)),
    });
    await show({}, walletOps);
    await fireEvent.press(screen.getByTestId('add-import'));
    await fireEvent.press(screen.getByTestId('import-continue'));
    await screen.findByDisplayValue('Imported 1');
    await settle();
    await fireEvent.press(screen.getByTestId('add-submit'));
    expect(await screen.findByText(/You already have a wallet called/)).toBeOnTheScreen();
    expect(walletOps.importDiscard).not.toHaveBeenCalled();
  });

  it('discards the key when the sheet closes at the name step', async () => {
    const { walletOps } = await show();
    await fireEvent.press(screen.getByTestId('add-import'));
    await fireEvent.press(screen.getByTestId('import-continue'));
    await screen.findByDisplayValue('Imported 1');
    await fireEvent.press(screen.getByLabelText(addWalletCopy.close));
    expect(walletOps.importDiscard).toHaveBeenCalledWith(handle);
  });
});

describe('closing', () => {
  it('Android back steps back before it closes', async () => {
    const pressBack = mockBackButton();
    const { onClose } = await show();
    await fireEvent.press(screen.getByTestId('add-create'));
    await act(() => {
      pressBack();
    });
    expect(screen.getByTestId('add-create')).toBeOnTheScreen();
    expect(onClose).not.toHaveBeenCalled();
    await act(() => {
      pressBack();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
