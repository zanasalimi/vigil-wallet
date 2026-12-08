import { createLinkInbox, pairingUriFromLink } from './links';

const uri =
  'wc:7f6e504bfad60b485450578e05678ed3e8e8c4751d3c6160be17160d63ec90f9@2?relay-protocol=irn&symKey=587d5484ce2a2a6ee3ba1962fdd7e8588e06200c46823bd18fbd67def96ad303';

describe('pairingUriFromLink', () => {
  it('reads the pairing code out of a Vigil link', () => {
    expect(pairingUriFromLink(`vigil://wc?uri=${encodeURIComponent(uri)}`)).toBe(uri);
  });

  it('accepts a bare WalletConnect link', () => {
    expect(pairingUriFromLink(uri)).toBe(uri);
  });

  it.each([
    ['another host', `vigil://send?uri=${encodeURIComponent(uri)}`],
    ['another scheme', `https://wc?uri=${encodeURIComponent(uri)}`],
    [
      'a code that is not WalletConnect',
      `vigil://wc?uri=${encodeURIComponent('https://evil.example')}`,
    ],
    ['a missing code', 'vigil://wc'],
    ['an empty code', 'vigil://wc?uri='],
    ['an oversized code', `vigil://wc?uri=${encodeURIComponent(`wc:${'a'.repeat(3000)}`)}`],
    ['a broken escape', 'vigil://wc?uri=%E0%A4%A'],
  ])('ignores %s', (_name, link) => {
    expect(pairingUriFromLink(link)).toBeNull();
  });

  it('ignores a second code in the same link', () => {
    expect(pairingUriFromLink(`vigil://wc?uri=${encodeURIComponent(uri)}&uri=wc:other`)).toBe(uri);
  });
});

describe('link inbox', () => {
  it('holds the latest code until it is taken, once', () => {
    const inbox = createLinkInbox();
    inbox.put('wc:a');
    inbox.put('wc:b');
    expect(inbox.take()).toBe('wc:b');
    expect(inbox.take()).toBeNull();
  });

  it('tells a listener when a code arrives', () => {
    const inbox = createLinkInbox();
    const seen = jest.fn();
    const off = inbox.subscribe(seen);
    inbox.put('wc:a');
    off();
    inbox.put('wc:b');
    expect(seen).toHaveBeenCalledTimes(1);
  });
});
