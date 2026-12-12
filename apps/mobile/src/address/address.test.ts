import fc from 'fast-check';

import {
  blockedReason,
  chunkAddress,
  diffAddresses,
  findLookalike,
  parseRecipient,
  sameAddress,
} from './address';

const checksummed = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const lower = checksummed.toLowerCase();
const upper = `0x${checksummed.slice(2).toUpperCase()}`;
const badMixed = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD';

describe('parseRecipient', () => {
  it('ignores the invisible direction and joiner marks that copying from right-to-left text adds', () => {
    for (const mark of ['\u200e', '\u200f', '\u200b', '\u2066', '\u2069', '\ufeff']) {
      expect(parseRecipient(`${mark}${checksummed}${mark}`)).toEqual({
        kind: 'address',
        address: checksummed,
      });
    }
    expect(parseRecipient(`${checksummed.slice(0, 10)}\u200b${checksummed.slice(10)}`)).toEqual({
      kind: 'address',
      address: checksummed,
    });
  });

  it('still refuses a look-alike digit hidden among invisible marks', () => {
    expect(parseRecipient(`\u200e${checksummed.slice(0, -1)}\u0430`).kind).toBe('invalid');
  });

  it('accepts checksummed, all-lowercase and all-uppercase addresses', () => {
    for (const input of [checksummed, lower, upper]) {
      expect(parseRecipient(input)).toEqual({ kind: 'address', address: checksummed });
    }
  });

  it('trims surrounding whitespace', () => {
    expect(parseRecipient(`  ${lower}\n`)).toEqual({ kind: 'address', address: checksummed });
  });

  it('refuses a mixed-case address with a bad checksum', () => {
    expect(parseRecipient(badMixed)).toEqual({ kind: 'bad-checksum' });
  });

  it('treats a dotted name as an ENS candidate', () => {
    expect(parseRecipient('ali.eth')).toEqual({ kind: 'name', name: 'ali.eth' });
  });

  it('refuses anything else', () => {
    for (const input of ['', '0x123', 'hello', `0x${'g'.repeat(40)}`, `${checksummed}0`]) {
      expect(parseRecipient(input)).toEqual({ kind: 'invalid' });
    }
  });

  it('never throws on arbitrary text', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (text) => {
        expect(() => parseRecipient(text)).not.toThrow();
      }),
    );
  });
});

describe('sameAddress', () => {
  it('compares case-insensitively', () => {
    expect(sameAddress(checksummed, lower)).toBe(true);
    expect(sameAddress(checksummed, `0x${'1'.repeat(40)}`)).toBe(false);
  });
});

describe('chunkAddress', () => {
  it('splits the 40 hex digits into ten groups of four', () => {
    const groups = chunkAddress(checksummed);
    expect(groups).toHaveLength(10);
    expect(groups.every((group) => group.length === 4)).toBe(true);
    expect(`0x${groups.join('')}`).toBe(checksummed);
  });
});

describe('blockedReason', () => {
  it('blocks the zero address and the burn address', () => {
    expect(blockedReason(`0x${'0'.repeat(40)}`, [])).toBe('burn');
    expect(blockedReason('0x000000000000000000000000000000000000dEaD', [])).toBe('burn');
    expect(blockedReason('0x000000000000000000000000000000000000dead', [])).toBe('burn');
  });

  it('blocks the contract of the selected token', () => {
    expect(blockedReason(checksummed, [lower])).toBe('token-contract');
    expect(blockedReason(checksummed, [])).toBeNull();
  });
});

describe('findLookalike', () => {
  const known = '0x1111111111111111111111111111111111111111';
  const near = '0x1111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1111';
  const knownWithEnds = '0x1111bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb1111';
  const day = 24 * 60 * 60 * 1000;
  const now = 1_800_000_000_000;

  it('flags the same first and last four characters', () => {
    expect(
      findLookalike(near, [{ address: knownWithEnds, lastUsedAt: null, label: 'Sara' }], now),
    ).toEqual({ address: knownWithEnds, label: 'Sara' });
  });

  it('is case-insensitive', () => {
    expect(
      findLookalike(
        near.toUpperCase().replace('0X', '0x'),
        [{ address: knownWithEnds, lastUsedAt: null, label: 'Sara' }],
        now,
      ),
    ).not.toBeNull();
  });

  it('never flags the same address', () => {
    expect(
      findLookalike(
        known,
        [{ address: known.toUpperCase().replace('0X', '0x'), lastUsedAt: null, label: 'x' }],
        now,
      ),
    ).toBeNull();
  });

  it('uses a shorter match of three and three only for addresses used in the last 30 days', () => {
    const make = (middle: string) => `0x111${middle.repeat(34)}999`;
    const known3 = make('a');
    const recent = { address: known3, lastUsedAt: now - 5 * day, label: 'Recent' };
    const old = { address: known3, lastUsedAt: now - 40 * day, label: 'Old' };
    expect(findLookalike(make('b'), [recent], now)).toEqual({
      address: recent.address,
      label: 'Recent',
    });
    expect(findLookalike(make('b'), [old], now)).toBeNull();
  });

  it('does not flag unrelated addresses', () => {
    expect(
      findLookalike(checksummed, [{ address: known, lastUsedAt: now, label: 'x' }], now),
    ).toBeNull();
  });
});

describe('diffAddresses', () => {
  it('marks only the differing hex digits', () => {
    const a = '0x1111111111111111111111111111111111111111';
    const b = '0x1111111111111111111111111111111111111112';
    const marks = diffAddresses(a, b);
    expect(marks).toHaveLength(40);
    expect(marks.filter(Boolean)).toHaveLength(1);
    expect(marks[39]).toBe(true);
  });

  it('ignores letter case', () => {
    expect(diffAddresses(checksummed, lower).some(Boolean)).toBe(false);
  });
});

describe('parseRecipient input shape', () => {
  it('does not read an address out of the end of longer text', () => {
    expect(parseRecipient(`zz${lower}`)).toEqual({ kind: 'invalid' });
  });

  it('reads an address with upper-case digits as an address', () => {
    expect(parseRecipient(upper)).toEqual({ kind: 'address', address: checksummed });
  });

  it('does not take a hex-looking string with a dot for an ENS name', () => {
    expect(parseRecipient('0xabc.eth')).toEqual({ kind: 'invalid' });
  });
});

describe('blockedReason against a token list', () => {
  const other = '0x2222222222222222222222222222222222222222';

  it('lets an address through when it is not one of the listed token contracts', () => {
    expect(blockedReason(checksummed, [other])).toBeNull();
  });

  it('blocks a listed token contract in any casing', () => {
    expect(blockedReason(checksummed, [other, lower])).toBe('token-contract');
  });
});

describe('findLookalike boundaries', () => {
  const day = 24 * 60 * 60 * 1000;
  const now = 1_800_000_000_000;
  const address = (head: string, middle: string, tail: string): string =>
    `0x${head}${middle.repeat(40 - head.length - tail.length)}${tail}`;
  const knownAt = (lastUsedAt: number | null) => [
    { address: address('abcd', '0', 'ef12'), label: 'Sara', lastUsedAt },
  ];

  it('does not flag an address that only shares its last characters', () => {
    expect(findLookalike(address('0000', '1', 'ef12'), knownAt(null), now)).toBeNull();
  });

  it('does not flag an address that only shares its first characters', () => {
    expect(findLookalike(address('abcd', '1', '0000'), knownAt(null), now)).toBeNull();
  });

  it('flags an address sharing four and four characters', () => {
    expect(findLookalike(address('abcd', '1', 'ef12'), knownAt(null), now)).toEqual({
      address: address('abcd', '0', 'ef12'),
      label: 'Sara',
    });
  });

  it('flags three and three characters only for an address used in the last 30 days', () => {
    const threeAndThree = address('abc9', '1', 'af12');
    expect(findLookalike(threeAndThree, knownAt(null), now)).toBeNull();
    expect(findLookalike(threeAndThree, knownAt(now - 30 * day), now)).not.toBeNull();
    expect(findLookalike(threeAndThree, knownAt(now - 30 * day - 1), now)).toBeNull();
  });
});
