import { bookSlots } from './bookSlots';
import { vaultReadSlots } from '../vaults/types';

const real = {
  chainId: 84532,
  safe: '0x00000000000000000000000000000000000000c3',
  delay: '0x00000000000000000000000000000000000000d4',
} as const;

describe('bookSlots', () => {
  it("takes the slots the core's plan names, real and pad alike", async () => {
    const slots = Array.from({ length: 12 }, (_, index) => ({
      chainId: '84532',
      safe: `0x${(index + 1).toString(16).padStart(40, '0')}`,
      delay: `0x${(index + 101).toString(16).padStart(40, '0')}`,
      real: index === 0,
    }));
    const vault = {
      bookSlotPlan: () => Promise.resolve({ status: 'ok' as const, slots, reserves: [] }),
    };
    const result = await bookSlots(vault, [real], 84532);
    expect(result).toHaveLength(12);
    expect(result.filter((slot) => slot.real)).toHaveLength(1);
    expect(result[0]?.vault.chainId).toBe(84532);
  });

  it('falls back to the fixed slot count when the plan cannot be read', async () => {
    const vault = {
      bookSlotPlan: () => Promise.resolve({ status: 'failed' as const, reason: 'locked' as const }),
    };
    const result = await bookSlots(vault, [real], 84532);
    expect(result.filter((slot) => slot.real)).toHaveLength(1);
    expect(result.length).toBeGreaterThanOrEqual(1);
    expect(result.length).toBeLessThanOrEqual(vaultReadSlots);
  });
});
