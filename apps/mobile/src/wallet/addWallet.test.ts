import {
  defaultNameFor,
  importBeginMessage,
  nameFailureMessage,
  addFailureMessage,
} from './addWallet';

describe('defaultNameFor', () => {
  it('takes the smallest free number, starting at 2 for wallets and 1 for the others', () => {
    expect(defaultNameFor('Wallet', ['Main'])).toBe('Wallet 2');
    expect(defaultNameFor('Wallet', ['Main', 'Wallet 2', 'Wallet 4'])).toBe('Wallet 3');
    expect(defaultNameFor('Watched', [])).toBe('Watched 1');
    expect(defaultNameFor('Imported', ['Imported 1'])).toBe('Imported 2');
  });

  it('compares names without caring about case or spaces around them', () => {
    expect(defaultNameFor('Wallet', ['main', ' wallet 2 '])).toBe('Wallet 3');
  });
});

describe('messages', () => {
  it('says what is wrong with a name', () => {
    expect(nameFailureMessage('name_empty', 'x')).toBe('Give your wallet a name.');
    expect(nameFailureMessage('name_too_long', 'x')).toBe(
      'That name is too long. Use up to 24 characters.',
    );
    expect(nameFailureMessage('name_taken', 'Main')).toBe(
      'You already have a wallet called Main. Choose another name.',
    );
    expect(nameFailureMessage('name_address_like', 'x')).toBe(
      "A name can't look like an address. Choose another name.",
    );
  });

  it('turns an add failure into words, or null when the sheet should just close', () => {
    const ctx = { limit: 8, name: 'Main', listed: null };
    expect(addFailureMessage('full', ctx)).toContain('You have 8 wallets');
    expect(addFailureMessage('keys_exhausted', ctx)).toContain("can't make more wallets");
    expect(addFailureMessage('unreadable', ctx)).toContain('Your keys are safe');
    expect(addFailureMessage('failed', ctx)).toBe(
      "Couldn't add the wallet. Nothing was changed. Try again.",
    );
    expect(addFailureMessage('locked', ctx)).toBeNull();
    expect(addFailureMessage('own_address', ctx)).toContain('belongs to a key on this phone');
    expect(addFailureMessage('name_empty', ctx)).toBe('Give your wallet a name.');
  });

  it('picks the address_taken words by what the address is listed as', () => {
    expect(addFailureMessage('address_taken', { limit: 8, name: '', listed: 'watch' })).toBe(
      "You're already watching that address.",
    );
    expect(addFailureMessage('address_taken', { limit: 8, name: '', listed: 'derived' })).toBe(
      "That's already one of your wallets.",
    );
  });

  it('gives one wording for a duplicate key and for one of its own', () => {
    expect(importBeginMessage('key_held', 8)).toBe('That key is already in Vigil.');
    expect(importBeginMessage('invalid', 8)).toContain('64 characters');
    expect(importBeginMessage('watch_exists', 8)).toContain('Remove it first');
    expect(importBeginMessage('full', 8)).toContain('You have 8 wallets');
    expect(importBeginMessage('failed', 8)).toBe(
      "Couldn't import the key. Nothing was changed. Try again.",
    );
    expect(importBeginMessage('cancelled', 8)).toBeNull();
    expect(importBeginMessage('locked', 8)).toBeNull();
  });
});
