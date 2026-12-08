import { createCooldownHandoff } from './handoff';

describe('cooldown handoff', () => {
  it('holds nothing until the vault screen puts a choice in', () => {
    expect(createCooldownHandoff().peek()).toBeNull();
  });

  it('keeps the choice for repeated reads until it is cleared', () => {
    const handoff = createCooldownHandoff();
    handoff.put(24);
    expect(handoff.peek()).toBe(24);
    expect(handoff.peek()).toBe(24);
    handoff.clear();
    expect(handoff.peek()).toBeNull();
  });

  it('keeps only the latest choice', () => {
    const handoff = createCooldownHandoff();
    handoff.put(24);
    handoff.put(48);
    expect(handoff.peek()).toBe(48);
  });
});
