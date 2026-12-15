import { displayVaultName, vaultSpoken } from './vaultName';

describe('displayVaultName', () => {
  it('keeps an ordinary name', () => {
    expect(displayVaultName("Ana's vault")).toBe("Ana's vault");
  });

  it('strips control and bidirectional characters', () => {
    expect(displayVaultName('Ana\u202e\u0007 vault\u200b')).toBe('Ana vault');
  });

  it('cuts a long name at 32 characters', () => {
    const name = displayVaultName('x'.repeat(80));
    expect(Array.from(name)).toHaveLength(32);
  });

  it('falls back to a word when there is nothing visible, never an address', () => {
    expect(displayVaultName('\u200b\u200b')).toBe('A vault');
    expect(displayVaultName(undefined)).toBe('A vault');
  });

  it('composes combining marks', () => {
    expect(displayVaultName('Cafe\u0301')).toBe('Caf\u00e9');
  });
});

describe('vaultSpoken', () => {
  it('names the role in words', () => {
    expect(vaultSpoken("Ana's vault", 'guardian')).toBe("Ana's vault, you are a guardian");
    expect(vaultSpoken('My vault', 'owner')).toBe('My vault, you are the owner');
  });
});
