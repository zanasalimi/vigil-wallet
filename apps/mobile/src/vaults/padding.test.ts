import { padVaults, shuffled, vaultSlots } from './padding';
import { vaultReadSlots } from './types';

const own = (index: number) => ({
  chainId: 84532,
  safe: `0x${index.toString(16).padStart(40, '9')}` as const,
  delay: `0x${index.toString(16).padStart(40, '8')}` as const,
});

describe('vault slots', () => {
  it.each([0, 1, 2, 4])('has exactly four slots for %i vaults, real ones first', (count) => {
    const real = Array.from({ length: count }, (_, index) => own(index + 1));
    const slots = vaultSlots(real, 84532);
    expect(slots).toHaveLength(vaultReadSlots);
    expect(slots.filter((slot) => slot.real).map((slot) => slot.vault)).toEqual(real);
    expect(slots.slice(0, count).every((slot) => slot.real)).toBe(true);
    expect(new Set(slots.map((slot) => slot.vault.safe)).size).toBe(vaultReadSlots);
  });

  it('never drops a real vault it is somehow holding past the four slots', () => {
    const real = Array.from({ length: 6 }, (_, index) => own(index + 1));
    expect(vaultSlots(real, 84532).filter((slot) => slot.real)).toHaveLength(6);
  });

  it('has one pad vault for every slot', () => {
    expect(padVaults(84532)).toHaveLength(vaultReadSlots);
  });
});

describe('shuffled', () => {
  it('keeps every slot and follows the random source', () => {
    const items = [1, 2, 3, 4];
    expect(shuffled(items, () => 0)).toEqual([2, 3, 4, 1]);
    expect([...shuffled(items)].sort()).toEqual(items);
    expect(items).toEqual([1, 2, 3, 4]);
  });
});
