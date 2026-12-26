import type { Wallet, WalletId } from '../../modules/signer';
import { resolveSelection, type WalletSelectionData } from './selection';

const id = (n: number): WalletId => n as WalletId;
const wallet = (n: number, overrides: Partial<Wallet> = {}): Wallet => ({
  id: id(n),
  kind: 'derived',
  name: `Wallet ${String(n)}`,
  address: `0x${String(n).padStart(40, '0')}`,
  canSign: true,
  ownsVault: false,
  accountIndex: n,
  ...overrides,
});
const safe = '0x1111111111111111111111111111111111111111' as const;
const vault = { chainId: 84532, safe };

describe('resolveSelection', () => {
  it('starts on the first wallet that signs when nothing is stored', () => {
    const result = resolveSelection(null, [wallet(1, { canSign: false }), wallet(2)], []);
    expect(result?.selection).toEqual({ kind: 'wallet', id: id(2) });
    expect(result?.lastWallet.id).toBe(id(2));
    expect(result?.lastSigning.id).toBe(id(2));
  });

  it('keeps a stored wallet that is still listed', () => {
    const stored: WalletSelectionData = {
      selection: { kind: 'wallet', id: id(3) },
      lastWallet: id(3),
      lastSigning: id(3),
    };
    const result = resolveSelection(stored, [wallet(1), wallet(3)], []);
    expect(result?.selection).toEqual({ kind: 'wallet', id: id(3) });
  });

  it('falls back to the first signing wallet when the stored one is gone', () => {
    const stored: WalletSelectionData = {
      selection: { kind: 'wallet', id: id(9) },
      lastWallet: id(9),
      lastSigning: id(9),
    };
    const result = resolveSelection(stored, [wallet(1), wallet(2)], []);
    expect(result?.selection).toEqual({ kind: 'wallet', id: id(1) });
    expect(result?.lastWallet.id).toBe(id(1));
    expect(result?.lastSigning.id).toBe(id(1));
  });

  it('keeps a selected vault, and leaves the wallet it acts for unchanged', () => {
    const stored: WalletSelectionData = {
      selection: { kind: 'vault', vault },
      lastWallet: id(2),
      lastSigning: id(2),
    };
    const result = resolveSelection(stored, [wallet(1), wallet(2)], [vault]);
    expect(result?.selection).toEqual({ kind: 'vault', vault });
    expect(result?.lastSigning.id).toBe(id(2));
  });

  it('leaves a vault that is forgotten and returns to the last wallet', () => {
    const stored: WalletSelectionData = {
      selection: { kind: 'vault', vault },
      lastWallet: id(2),
      lastSigning: id(2),
    };
    const result = resolveSelection(stored, [wallet(1), wallet(2)], []);
    expect(result?.selection).toEqual({ kind: 'wallet', id: id(2) });
  });

  it('never makes a watch wallet the signing wallet', () => {
    const stored: WalletSelectionData = {
      selection: { kind: 'wallet', id: id(5) },
      lastWallet: id(5),
      lastSigning: id(5),
    };
    const result = resolveSelection(
      stored,
      [wallet(1), wallet(5, { kind: 'watch', canSign: false })],
      [],
    );
    expect(result?.selection).toEqual({ kind: 'wallet', id: id(5) });
    expect(result?.lastWallet.id).toBe(id(5));
    expect(result?.lastSigning.id).toBe(id(1));
  });

  it('has no selection when no wallet exists', () => {
    expect(resolveSelection(null, [], [])).toBeNull();
  });

  it('has no selection when only watch wallets exist', () => {
    expect(resolveSelection(null, [wallet(1, { kind: 'watch', canSign: false })], [])).toBeNull();
  });
});
