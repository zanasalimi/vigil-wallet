import { act, fireEvent, render, screen } from '@testing-library/react-native';

import type { Wallet } from '../../modules/signer';
import { stubMeasureInWindow } from '../../test/fakes/measure';
import { walletIdOf } from '../../test/fakes/wallets';
import { walletCopy } from '../copy/wallets';
import type { AmountView } from '../wallet/menuRows';
import type { VaultEntry } from '../wallet/vaultEntries';
import { WalletMenu, type WalletMenuProps } from './WalletMenu';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const main: Wallet = {
  id: walletIdOf(1),
  kind: 'derived',
  name: 'Main',
  address: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  canSign: true,
  ownsVault: false,
  accountIndex: 0,
};
const savings: Wallet = { ...main, id: walletIdOf(2), name: 'Savings', accountIndex: 1 };
const vault: VaultEntry = {
  kind: 'vault',
  vault: { chainId: 84532, safe: '0x1111111111111111111111111111111111111111' },
  name: 'My vault',
  delay: '24h',
  state: 'ready',
  owner: main.id,
};

const amount = (entry: Wallet | VaultEntry): AmountView => ({
  kind: 'ready',
  text: 'canSign' in entry ? '$1.00' : '$96,000.00',
});

function setup(overrides: Partial<WalletMenuProps> = {}): WalletMenuProps {
  return {
    current: { name: 'Main', address: main.address },
    wallets: [main, savings],
    vaults: [],
    selection: { kind: 'wallet', id: main.id },
    amountOf: amount,
    offline: false,
    discovering: false,
    explained: true,
    onExplained: jest.fn(),
    onPick: jest.fn(),
    onOpenVault: jest.fn(),
    onAdd: jest.fn(),
    ...overrides,
  };
}

async function open() {
  await fireEvent.press(screen.getByRole('button', { name: 'Main, switch wallet' }));
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  stubMeasureInWindow();
});

describe('WalletMenu', () => {
  it('shows the pill as a collapsed button and no menu until it is pressed', async () => {
    await render(<WalletMenu {...setup()} />);
    expect(
      screen.getByRole('button', { name: 'Main, switch wallet', expanded: false }),
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('wallet-menu')).toBeNull();
  });

  it('opens a menu of every wallet and the Add or import row', async () => {
    await render(<WalletMenu {...setup()} />);
    await open();
    expect(screen.getByTestId('wallet-menu')).toBeOnTheScreen();
    expect(screen.getByRole('menuitem', { name: 'Main, $1.00, selected' })).toBeOnTheScreen();
    expect(
      screen.getByRole('menuitem', { name: 'Savings, $1.00, not selected' }),
    ).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Add or import' })).toBeOnTheScreen();
  });

  it('switches to the picked wallet and closes after the check lands', async () => {
    jest.useFakeTimers();
    const props = setup();
    await render(<WalletMenu {...props} />);
    await open();
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Savings, $1.00, not selected' }));
    expect(props.onPick).toHaveBeenCalledWith({ kind: 'wallet', id: savings.id });
    await act(() => {
      jest.advanceTimersByTime(200);
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });
    expect(screen.queryByTestId('wallet-menu')).toBeNull();
    jest.useRealTimers();
  });

  it('says it is still looking for wallets inside the menu, never on Home', async () => {
    await render(<WalletMenu {...setup({ discovering: true, wallets: [main] })} />);
    const words = `${walletCopy.notices.discovery.title}. ${walletCopy.notices.discovery.body}`;
    expect(screen.queryByText(words)).toBeNull();
    await open();
    expect(screen.getByText(words)).toBeOnTheScreen();
  });

  it('stops saying it is looking once other wallets are listed', async () => {
    await render(<WalletMenu {...setup({ discovering: true })} />);
    await open();
    expect(screen.queryByText(/Looking for your other wallets/)).toBeNull();
  });

  it('stays quiet about discovery once it has finished', async () => {
    await render(<WalletMenu {...setup({ discovering: false })} />);
    await open();
    expect(screen.queryByText(/Looking for your other wallets/)).toBeNull();
  });

  it('opens Add or import', async () => {
    jest.useFakeTimers();
    const props = setup();
    await render(<WalletMenu {...props} />);
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Add or import' }));
    expect(props.onAdd).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  it('says the one-line explainer the first time and marks it said', async () => {
    const props = setup({ explained: false });
    await render(<WalletMenu {...props} />);
    await open();
    expect(screen.getByText(walletCopy.menu.explainer)).toBeOnTheScreen();
    expect(props.onExplained).toHaveBeenCalledTimes(1);
  });

  it('does not say it again once it was said', async () => {
    await render(<WalletMenu {...setup()} />);
    await open();
    expect(screen.queryByText(walletCopy.menu.explainer)).toBeNull();
  });

  it('selects a ready vault like a wallet', async () => {
    jest.useFakeTimers();
    const props = setup({ vaults: [vault] });
    await render(<WalletMenu {...props} />);
    await open();
    await fireEvent.press(
      screen.getByRole('menuitem', {
        name: 'My vault, vault, 24h delay, $96,000.00, not selected',
      }),
    );
    expect(props.onPick).toHaveBeenCalledWith({ kind: 'vault', vault: vault.vault });
    expect(props.onOpenVault).not.toHaveBeenCalled();
    jest.useRealTimers();
  });

  it.each(['setup_not_finished', 'mismatch'] as const)(
    'does not switch to a vault that is %s, and hands it to its screen',
    async (state) => {
      jest.useFakeTimers();
      const props = setup({ vaults: [{ ...vault, state }] });
      await render(<WalletMenu {...props} />);
      await open();
      await fireEvent.press(screen.getByRole('menuitem', { name: /^My vault, vault/ }));
      expect(props.onOpenVault).toHaveBeenCalledWith({ ...vault, state });
      expect(props.onPick).not.toHaveBeenCalled();
      jest.useRealTimers();
    },
  );

  it('draws a vault selection in the pill with the vault icon', async () => {
    await render(
      <WalletMenu
        {...setup({
          current: { name: 'My vault', address: null },
          selection: { kind: 'vault', vault: vault.vault },
          vaults: [vault],
        })}
      />,
    );
    expect(screen.getByRole('button', { name: 'My vault, switch wallet' })).toBeOnTheScreen();
    expect(screen.queryByTestId('identicon', { includeHiddenElements: true })).toBeNull();
  });

  it("waits on a skeleton, says Updating... at 2 s and Couldn't load at 10 s", async () => {
    jest.useFakeTimers();
    await render(<WalletMenu {...setup({ amountOf: () => ({ kind: 'none' }) })} />);
    await open();
    expect(screen.queryByText('Updating...')).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(2000);
      await Promise.resolve();
    });
    expect(
      screen.getAllByText('Updating...', { includeHiddenElements: true }).length,
    ).toBeGreaterThan(0);
    await act(async () => {
      jest.advanceTimersByTime(8000);
      await Promise.resolve();
    });
    expect(
      screen.getAllByText("Couldn't load", { includeHiddenElements: true }).length,
    ).toBeGreaterThan(0);
    jest.useRealTimers();
  });
});
