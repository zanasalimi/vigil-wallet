import { contactLookalike } from './contactLookalike';

const sara = '0x71C90e3a8F21bD4c7709Ab1e44e2b9d05c7e8a3F';
// Same first four and last four characters as Sara, different in the middle.
const fake = '0x71C9b07de2A11c4F09e5D2b77aa1C04d1e9a8a3F';
const stranger = '0x4bA27cE09d13F5a6B8c2D4e6F8a0B1c3D5e79E1f';
const now = 1_700_000_000_000;

const context = {
  contacts: [{ name: 'Sara', address: sara }],
  recents: [],
  own: [],
  now,
};

describe('contactLookalike', () => {
  it('names the saved contact whose first and last characters the address copies', () => {
    expect(contactLookalike(fake, context)).toEqual({ address: sara, label: 'Sara' });
  });

  it('finds nothing for an unrelated address', () => {
    expect(contactLookalike(stranger, context)).toBeNull();
  });

  it('does not count the contact itself', () => {
    expect(contactLookalike(sara, context)).toBeNull();
  });

  it('also checks the people this account sent to and its own wallets', () => {
    expect(
      contactLookalike(fake, {
        contacts: [],
        recents: [{ address: sara, lastUsedAt: now, count: 1 }],
        own: [],
        now,
      }),
    ).toEqual({ address: sara, label: sara });
    expect(
      contactLookalike(fake, {
        contacts: [],
        recents: [],
        own: [{ name: 'Main', address: sara, role: 'sender' }],
        now,
      }),
    ).toEqual({ address: sara, label: 'Main' });
  });
});
