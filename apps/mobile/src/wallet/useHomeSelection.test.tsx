import { act, renderHook } from '@testing-library/react-native';

import type { Wallet, WalletId } from '../../modules/signer';
import { emptyPersona } from '../store/persona';
import { createStore } from '../store/store';
import { useHomeSelectionFor, type HomeSelectionState } from './useHomeSelection';
import type { VaultKeyRef } from './selection';
import type { WalletsState } from './useWallets';

const wallet = (n: number, overrides: Partial<Wallet> = {}): Wallet => ({
  id: n as WalletId,
  kind: 'derived',
  name: `Wallet ${String(n)}`,
  address: `0x${String(n).padStart(40, '0')}`,
  canSign: true,
  ownsVault: false,
  accountIndex: n,
  ...overrides,
});
const ready = (wallets: Wallet[]): WalletsState => ({
  status: 'ready',
  wallets,
  limit: 8,
  keysExhausted: false,
  discoveryPending: false,
  backupStale: false,
  unlisted: 0,
});
const vault: VaultKeyRef = { chainId: 84532, safe: '0x1111111111111111111111111111111111111111' };

function mount(state: WalletsState, vaults: readonly VaultKeyRef[] = []) {
  const persona = createStore(emptyPersona);
  const view = renderHook(
    (props: { state: WalletsState; vaults: readonly VaultKeyRef[] }) =>
      useHomeSelectionFor(props.state, props.vaults, persona),
    { initialProps: { state, vaults } },
  );
  return { persona, view };
}

const current = (view: { result: { current: HomeSelectionState | null } }): HomeSelectionState => {
  if (view.result.current === null) throw new Error('no selection');
  return view.result.current;
};

describe('useHomeSelectionFor', () => {
  it('has no selection while the wallets load or the signer is locked', async () => {
    for (const state of [{ status: 'loading' }, { status: 'locked' }] as const) {
      const { view } = mount(state);
      expect((await view).result.current).toBeNull();
    }
  });

  it('starts on the first wallet that signs and stores that choice', async () => {
    const { persona, view } = mount(ready([wallet(1), wallet(2)]));
    const shown = current(await view);
    expect(shown.selection).toEqual({ kind: 'wallet', id: 1 });
    expect(persona.get().walletSelection).toEqual({
      selection: { kind: 'wallet', id: 1 },
      lastWallet: 1,
      lastSigning: 1,
    });
  });

  it('shows the one wallet that still signs when the list cannot be read', async () => {
    const { view } = mount({ status: 'unreadable', first: wallet(1) });
    expect(current(await view).lastSigning.id).toBe(1);
  });

  it('switches to another wallet and remembers it', async () => {
    const { persona, view } = mount(ready([wallet(1), wallet(2)]));
    const ran = await view;
    await act(() => {
      current(ran).select({ kind: 'wallet', id: 2 as WalletId });
    });
    expect(current(ran).selection).toEqual({ kind: 'wallet', id: 2 });
    expect(persona.get().walletSelection?.lastSigning).toBe(2);
  });

  it('keeps the signing wallet when a watch wallet is picked', async () => {
    const { view } = mount(ready([wallet(1), wallet(2, { kind: 'watch', canSign: false })]));
    const ran = await view;
    await act(() => {
      current(ran).select({ kind: 'wallet', id: 2 as WalletId });
    });
    expect(current(ran).lastWallet.id).toBe(2);
    expect(current(ran).lastSigning.id).toBe(1);
  });

  it('selects a vault without changing the signing wallet or the last wallet', async () => {
    const { view } = mount(ready([wallet(1), wallet(2)]), [vault]);
    const ran = await view;
    await act(() => {
      current(ran).select({ kind: 'wallet', id: 2 as WalletId });
    });
    await act(() => {
      current(ran).select({ kind: 'vault', vault });
    });
    expect(current(ran).selection).toEqual({ kind: 'vault', vault });
    expect(current(ran).lastSigning.id).toBe(2);
    expect(current(ran).lastWallet.id).toBe(2);
  });

  it('ignores a pick of a wallet or vault that does not exist', async () => {
    const { view } = mount(ready([wallet(1)]));
    const ran = await view;
    await act(() => {
      current(ran).select({ kind: 'wallet', id: 9 as WalletId });
      current(ran).select({ kind: 'vault', vault });
    });
    expect(current(ran).selection).toEqual({ kind: 'wallet', id: 1 });
  });

  it('falls back to the first signing wallet when the chosen one is removed', async () => {
    const { persona, view } = mount(ready([wallet(1), wallet(2)]));
    const ran = await view;
    await act(() => {
      current(ran).select({ kind: 'wallet', id: 2 as WalletId });
    });
    await act(async () => {
      await ran.rerender({ state: ready([wallet(1)]), vaults: [] });
    });
    expect(current(ran).selection).toEqual({ kind: 'wallet', id: 1 });
    expect(persona.get().walletSelection?.selection).toEqual({ kind: 'wallet', id: 1 });
  });
});
