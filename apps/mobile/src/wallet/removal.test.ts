import type { Wallet } from '../../modules/signer';
import { walletIdOf } from '../../test/fakes/wallets';
import type { SentRecord } from '../store/persona';
import { hasPendingSend, removalBlock, removalFailureMessage } from './removal';

const wallet = (serial: number, overrides: Partial<Wallet> = {}): Wallet => ({
  id: walletIdOf(serial),
  kind: 'derived',
  name: serial === 1 ? 'Main' : `Wallet ${String(serial)}`,
  address: `0x${String(serial).repeat(40)}`,
  canSign: true,
  ownsVault: false,
  accountIndex: serial - 1,
  ...overrides,
});

describe('removalBlock', () => {
  it('lets a second derived wallet go', () => {
    expect(removalBlock(wallet(2), [wallet(1), wallet(2)], 'My vault')).toBeNull();
  });

  it('keeps the owner of a vault, naming the vault', () => {
    const owner = wallet(2, { ownsVault: true });
    expect(removalBlock(owner, [wallet(1), owner], 'My vault')).toBe(
      "Wallet 2 owns My vault. It can't be removed while that vault exists.",
    );
  });

  it('keeps the last wallet from the recovery phrase, but not an import or a watch entry', () => {
    const only = wallet(1);
    const imported = wallet(2, { kind: 'imported' });
    const watch = wallet(3, { kind: 'watch', canSign: false });
    expect(removalBlock(only, [only, imported, watch], null)).toBe(
      'Keep at least one wallet from your recovery phrase.',
    );
    expect(removalBlock(imported, [only, imported, watch], null)).toBeNull();
    expect(removalBlock(watch, [only, imported, watch], null)).toBeNull();
  });
});

describe('removalFailureMessage', () => {
  it('turns the signer refusals into one sentence each', () => {
    expect(removalFailureMessage('pending', wallet(2), null)).toContain('still pending');
    expect(removalFailureMessage('last_derived', wallet(2), null)).toContain('Keep at least one');
    expect(removalFailureMessage('owns_vault', wallet(2), 'My vault')).toContain('owns My vault');
    expect(removalFailureMessage('failed', wallet(2), null)).toContain("Couldn't remove");
    expect(removalFailureMessage('cancelled', wallet(2), null)).toBeNull();
    expect(removalFailureMessage('locked', wallet(2), null)).toBeNull();
  });
});

describe('hasPendingSend', () => {
  const sent = (from: string, status: SentRecord['status']) => ({ from, status }) as SentRecord;

  it('is true while a send from that address is still pending, whatever the letter case', () => {
    expect(hasPendingSend([sent('0xABc', 'pending')], '0xabc')).toBe(true);
  });

  it('is false once it was mined, dropped or replaced, or when it is from another wallet', () => {
    expect(hasPendingSend([sent('0xabc', 'confirmed')], '0xabc')).toBe(false);
    expect(hasPendingSend([sent('0xabc', 'not-sent')], '0xabc')).toBe(false);
    expect(hasPendingSend([sent('0xdef', 'pending')], '0xabc')).toBe(false);
  });
});
