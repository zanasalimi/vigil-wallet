import { addWalletCopy } from './addWallet';

const sentences = (value: unknown): string[] => {
  if (typeof value === 'string') return [value];
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(sentences);
  return [];
};

describe('add wallet copy', () => {
  it('keeps developer words and dashes out of the interface', () => {
    for (const text of sentences(addWalletCopy)) {
      expect(text).not.toMatch(/\b(gas|nonce|derivation|account index|slot)\b/i);
      expect(text).not.toMatch(/[\u2014\u2013]/);
    }
  });

  it('numbers default names and says the limit with the number the core gave', () => {
    expect(addWalletCopy.watch.defaultName(1)).toBe('Watched 1');
    expect(addWalletCopy.import.defaultName(2)).toBe('Imported 2');
    expect(addWalletCopy.full.sentence(8)).toBe(
      'You have 8 wallets, the most this phone can hold. Remove one to add another.',
    );
  });
});
