import {
  domainChain,
  findLookalike,
  hostOf,
  isIdnHost,
  matchesReservedName,
  registrableDomain,
} from './domain';

describe('hostOf', () => {
  it('lowercases the host and drops the port, path and credentials', () => {
    expect(hostOf('https://User:pw@App.Uniswap.org:8443/swap?x=1')).toEqual({
      scheme: 'https',
      host: 'app.uniswap.org',
    });
  });

  it.each([
    '',
    'not a url',
    'javascript:alert(1)',
    'https://',
    'ftp://example.org',
    'https://a b.org',
  ])('refuses %p', (input) => {
    expect(hostOf(input)).toBeNull();
  });

  it('refuses a trailing dot and an over-long host', () => {
    expect(hostOf('https://example.org./')).toBeNull();
    expect(hostOf(`https://${'a'.repeat(254)}.org`)).toBeNull();
  });
});

describe('domainChain', () => {
  it('lists the host and each parent down to the registrable-looking pair', () => {
    expect(domainChain('a.b.example.org')).toEqual([
      'a.b.example.org',
      'b.example.org',
      'example.org',
    ]);
    expect(domainChain('example.org')).toEqual(['example.org']);
  });
});

describe('registrableDomain', () => {
  it('uses the last two labels', () => {
    expect(registrableDomain('app.uniswap.org')).toBe('uniswap.org');
  });

  it('keeps three labels under a known two-part suffix', () => {
    expect(registrableDomain('app.example.co.uk')).toBe('example.co.uk');
  });
});

describe('isIdnHost', () => {
  it('flags A-labels and raw Unicode', () => {
    expect(isIdnHost('xn--unswap-3ve.org')).toBe(true);
    expect(isIdnHost('uniswаp.org')).toBe(true);
    expect(isIdnHost('uniswap.org')).toBe(false);
  });
});

describe('findLookalike', () => {
  const known = ['uniswap.org', 'aave.com'];

  it('names the known domain for an edit distance of one or two', () => {
    expect(findLookalike('uniswaap.org', known)).toBe('uniswap.org');
    expect(findLookalike('un1swap.org', known)).toBe('uniswap.org');
  });

  it('catches a Cyrillic letter that looks like a Latin one', () => {
    expect(findLookalike('uniswаp.org', known)).toBe('uniswap.org');
  });

  it('ignores the real domain and its subdomains', () => {
    expect(findLookalike('uniswap.org', known)).toBeNull();
    expect(findLookalike('app.uniswap.org', known)).toBeNull();
  });

  it('ignores unrelated and very short names', () => {
    expect(findLookalike('example.org', known)).toBeNull();
    expect(findLookalike('aa.com', known)).toBeNull();
  });
});

describe('matchesReservedName', () => {
  it.each([
    'Vigil',
    'Vigil Wallet Support',
    'WalletConnect',
    'wallet support',
    'Support Team',
    'Security team',
    'MetaMask Support',
    'V1gil',
    'Vіgil',
  ])('reserves %p', (name) => {
    expect(matchesReservedName(name, 'evil.example')).toBe(true);
  });

  it('lets the owner of a reserved name use it', () => {
    expect(matchesReservedName('WalletConnect', 'walletconnect.com')).toBe(false);
    expect(matchesReservedName('Vigil', 'walletconnect.com')).toBe(true);
  });

  it('allows ordinary names', () => {
    expect(matchesReservedName('Uniswap', 'app.uniswap.org')).toBe(false);
  });
});
