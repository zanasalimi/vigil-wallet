import type { PairingBook } from '../../modules/signer';
import { guardianOwnerNames, joinNames } from './names';

describe('joinNames', () => {
  it.each([
    [[], ''],
    [['Ana'], 'Ana'],
    [['Ana', 'Leo'], 'Ana and Leo'],
    [['Ana', 'Leo', 'Sam'], 'Ana, Leo and Sam'],
  ])('reads %j as "%s"', (names, text) => {
    expect(joinNames(names)).toBe(text);
  });
});

describe('guardianOwnerNames', () => {
  const pairing = (role: 'guardian' | 'owner', peerLabel: string) =>
    ({ id: peerLabel + role, role, peerLabel }) as unknown as PairingBook['pairings'][number];

  it('lists each person this phone guards for once, and skips the people who guard it', () => {
    const book = {
      pairings: [
        pairing('guardian', 'Ana'),
        pairing('guardian', 'Ana'),
        pairing('owner', 'Sam'),
        pairing('guardian', ' '),
      ],
      vaults: [],
      successors: [],
    } satisfies PairingBook;
    expect(guardianOwnerNames(book)).toEqual(['Ana']);
  });
});
