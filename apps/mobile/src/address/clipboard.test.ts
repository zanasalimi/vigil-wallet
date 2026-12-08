import { clipboardMemoryMs, createClipboardGuard } from './clipboard';

const copied = '0x12ab00000000000000000000000000000000cdef';
const swapped = '0x12ab00000000000000000000000000000000fedc';
const other = '0x3333333333333333333333333333333333333333';

function guard() {
  const clock = { now: 1_000 };
  return { clock, guard: createClipboardGuard(new Uint8Array([1, 2, 3]), () => clock.now) };
}

describe('clipboard guard', () => {
  it('flags a pasted address that differs from the one Vigil copied', () => {
    const { guard: g } = guard();
    g.remember(copied);
    g.notePaste(swapped);
    expect(g.mismatchFor(swapped)).toBe(copied);
  });

  it('stays quiet when the paste is the copied address, in any letter case', () => {
    const { guard: g } = guard();
    g.remember(copied);
    g.notePaste(copied.toUpperCase().replace('0X', '0x'));
    expect(g.mismatchFor(copied)).toBeNull();
  });

  it('stays quiet when nothing was copied or nothing was pasted', () => {
    const { guard: g } = guard();
    g.notePaste(swapped);
    expect(g.mismatchFor(swapped)).toBeNull();
    g.remember(copied);
    const { guard: h } = guard();
    h.remember(copied);
    expect(h.mismatchFor(swapped)).toBeNull();
  });

  it('only applies to the pasted address, so a different recipient clears it', () => {
    const { guard: g } = guard();
    g.remember(copied);
    g.notePaste(swapped);
    expect(g.mismatchFor(other)).toBeNull();
    expect(g.mismatchFor(copied)).toBeNull();
  });

  it('forgets after ten minutes', () => {
    const { guard: g, clock } = guard();
    g.remember(copied);
    g.notePaste(swapped);
    clock.now += clipboardMemoryMs;
    expect(g.mismatchFor(swapped)).toBeNull();
  });

  it('a later paste of something else replaces the earlier one', () => {
    const { guard: g } = guard();
    g.remember(copied);
    g.notePaste(swapped);
    g.notePaste('not an address');
    expect(g.mismatchFor(swapped)).toBeNull();
  });

  it('clear drops everything', () => {
    const { guard: g } = guard();
    g.remember(copied);
    g.notePaste(swapped);
    g.clear();
    expect(g.mismatchFor(swapped)).toBeNull();
  });

  it('ignores text that is not an address when remembering', () => {
    const { guard: g } = guard();
    g.remember('hello');
    g.notePaste(swapped);
    expect(g.mismatchFor(swapped)).toBeNull();
  });
});
