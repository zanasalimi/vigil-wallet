import { walletCopy } from './wallets';

const sentences = (value: unknown): string[] => {
  if (typeof value === 'string') return [value];
  if (typeof value === 'function') return [];
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(sentences);
  return [];
};

describe('wallet copy', () => {
  it('never uses words the app keeps out of the interface', () => {
    for (const text of sentences(walletCopy)) {
      expect(text).not.toMatch(/\b(gas|nonce|derivation|account index|hex|slot)\b/i);
      expect(text).not.toMatch(/[\u2014\u2013]/);
    }
  });

  it('reads a wallet row for a screen reader in the order name, kind, amount, state', () => {
    expect(walletCopy.row.wallet('Main', null, '$12,480.32', true)).toBe(
      'Main, $12,480.32, selected',
    );
    expect(walletCopy.row.wallet('vitalik.eth', 'watch only', '0.0000 ETH', false)).toBe(
      'vitalik.eth, watch only, 0.0000 ETH, not selected',
    );
  });

  it('reads a vault row as a vault with its delay', () => {
    expect(walletCopy.row.vault('My vault', '24h delay', '$96,000.00', false)).toBe(
      'My vault, vault, 24h delay, $96,000.00, not selected',
    );
  });

  it('says the unlisted notice in the singular and the plural', () => {
    expect(walletCopy.notices.unlisted.title(1)).toBe("An imported key isn't shown");
    expect(walletCopy.notices.unlisted.title(3)).toBe("Some imported keys aren't shown");
    expect(walletCopy.notices.unlisted.body(1, 8)).toContain('1 imported key that');
    expect(walletCopy.notices.unlisted.body(3, 8)).toContain('3 imported keys that');
  });

  it('formats the stale amount and the vault delay', () => {
    expect(walletCopy.amount.ago('$12,480.32', 20)).toBe('$12,480.32 \u00b7 20 min ago');
    expect(walletCopy.vault.delay(48)).toBe('48h delay');
  });

  it('says a watched wallet cannot send or receive, and never mentions swapping', () => {
    expect(walletCopy.watchOnlyLine).toBe(
      "This wallet is watch only. Vigil can't send or receive for it.",
    );
    expect(sentences(walletCopy).join(' ').toLowerCase()).not.toContain('swap');
  });
});
