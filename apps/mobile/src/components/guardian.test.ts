import fc from 'fast-check';

import {
  blinkEveryMs,
  closedMs,
  doubleBlinkAfterMs,
  doubleBlinkChance,
  eyeGeometry,
  guardianDimensions,
  guardianMoods,
  guardianSizes,
  isAlive,
  moodColors,
  moodShapes,
  startBlinkLoop,
  unitOf,
  type EyeFrame,
} from './guardian';
import { theme } from '../theme';

const rest = (mood: EyeFrame['mood'] = 'idle'): EyeFrame => ({
  ...moodShapes[mood],
  lx: 0,
  ly: 0,
  blink: 0,
  shake: 0,
  time: 0,
  mood,
});

describe('guardian geometry', () => {
  it('sizes the canvas from tokens and keeps one aspect ratio', () => {
    for (const size of guardianSizes) {
      const { width, height } = guardianDimensions(size);
      expect(height / width).toBeGreaterThan(0.54);
      expect(height / width).toBeLessThan(0.62);
    }
    expect(guardianDimensions('hero')).toEqual({ width: theme.size['guardian-hero'], height: 132 });
    expect(guardianDimensions('badge').width).toBe(theme.size['guardian-badge']);
  });

  it('puts two mirrored eyes either side of the centre', () => {
    const { width, height } = guardianDimensions('lg');
    const left = eyeGeometry(-1, rest(), width, height);
    const right = eyeGeometry(1, rest(), width, height);
    expect(left.x + left.width / 2 + (right.x + right.width / 2)).toBeCloseTo(width);
    expect(left.width).toBeCloseTo(right.width);
    expect(left.y).toBeCloseTo(right.y);
  });

  it('squashes and widens the eye on a blink while keeping it on its centre line', () => {
    const open = eyeGeometry(1, rest(), 168, 92);
    const shut = eyeGeometry(1, { ...rest(), blink: 1 }, 168, 92);
    expect(shut.height).toBeLessThan(open.height * 0.2);
    expect(shut.width).toBeGreaterThan(open.width);
    expect(shut.y + shut.height / 2).toBeCloseTo(open.y + open.height / 2);
  });

  it('never lets an eye collapse below a visible sliver', () => {
    const shut = eyeGeometry(1, { ...rest('sleep'), blink: 1 }, 168, 92);
    expect(shut.height).toBeGreaterThan(0);
  });

  it('carves a smile only for the happy moods', () => {
    for (const mood of guardianMoods) {
      const geometry = eyeGeometry(1, rest(mood), 168, 92);
      expect(geometry.arch !== null).toBe(moodShapes[mood].smile > 0);
    }
  });

  it('slices the top of a worried eye with the inner corners higher', () => {
    const left = eyeGeometry(-1, rest('warn'), 168, 92);
    const right = eyeGeometry(1, rest('warn'), 168, 92);
    expect(left.slice).not.toBeNull();
    expect(right.slice).not.toBeNull();
    expect(eyeGeometry(1, rest('idle'), 168, 92).slice).toBeNull();
    const lastY = (path: string | null, index: number): number =>
      Number((path ?? '').match(/-?\d+(?:\.\d+)?,(-?\d+(?:\.\d+)?)/g)?.[index]?.split(',')[1]);
    // The inner edge of each eye sits higher (smaller y) than the outer edge.
    expect(lastY(left.slice, 2)).toBeLessThan(lastY(left.slice, 3));
    expect(lastY(right.slice, 3)).toBeLessThan(lastY(right.slice, 2));
  });

  it('sweeps side to side while scanning and shakes while alarmed', () => {
    const at = (time: number) => eyeGeometry(1, { ...rest('scan'), time }, 168, 92).x;
    expect(at(Math.PI / 4.8)).toBeGreaterThan(at(0));
    expect(at((3 * Math.PI) / 4.8)).toBeLessThan(at(0));
    const shaking = (time: number) =>
      eyeGeometry(1, { ...rest('alarm'), shake: 1, time }, 168, 92).x;
    expect(shaking(0.03)).not.toBeCloseTo(shaking(0));
  });

  it('keeps every eye on the canvas for any frame', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...guardianMoods),
        fc.double({ min: -1, max: 1, noNaN: true }),
        fc.double({ min: -1, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (mood, x, y, blink) => {
          const frame: EyeFrame = { ...rest(mood), lx: x * 1.1, ly: y * 0.6, blink };
          for (const side of [-1, 1] as const) {
            const g = eyeGeometry(side, frame, 168, 92);
            expect(g.x).toBeGreaterThanOrEqual(0);
            expect(g.x + g.width).toBeLessThanOrEqual(168);
            expect(g.y).toBeGreaterThanOrEqual(0);
            expect(g.y + g.height).toBeLessThanOrEqual(92);
          }
        },
      ),
    );
  });

  it('fits the eyes to whichever canvas side is tighter', () => {
    expect(unitOf(168, 92)).toBeCloseTo(168 / 13);
    expect(unitOf(130, 56)).toBeCloseTo(8);
    expect(unitOf(26, 40)).toBeCloseTo(2);
  });

  it('colours each mood from a semantic token', () => {
    expect(moodColors.idle).toBe(theme.color.text.primary);
    expect(moodColors.warn).toBe(theme.color.status.warning);
    expect(moodColors.alarm).toBe(theme.color.status.danger);
    expect(moodColors.ok).toBe(theme.color.status.safe);
    expect(moodColors.sleep).toBe(theme.color.status.asleep);
  });

  it('only keeps a frame clock running for moods that move by themselves', () => {
    expect(guardianMoods.filter(isAlive)).toEqual(['idle', 'scan', 'alarm', 'sleep']);
  });
});

describe('blink loop', () => {
  function harness(randoms: number[]) {
    const timers = new Map<number, { run: () => void; at: number }>();
    let id = 0;
    let now = 0;
    const events: string[] = [];
    const queue = [...randoms];
    const stop = startBlinkLoop({
      blink: () => events.push(`shut@${String(now)}`),
      open: () => events.push(`open@${String(now)}`),
      random: () => queue.shift() ?? 0.99,
      setTimer: (run, ms) => {
        id += 1;
        timers.set(id, { run, at: now + ms });
        return id;
      },
      clearTimer: (handle) => timers.delete(handle as number),
    });
    const advance = (ms: number) => {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= end)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (due === undefined) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].run();
      }
      now = end;
    };
    return { stop, advance, events, pending: () => timers.size };
  }

  it('shuts and reopens the lids after an irregular wait', () => {
    const loop = harness([0, 0.99]);
    loop.advance(blinkEveryMs.min - 1);
    expect(loop.events).toEqual([]);
    loop.advance(1);
    expect(loop.events).toEqual([`shut@${String(blinkEveryMs.min)}`]);
    loop.advance(closedMs);
    expect(loop.events[1]).toBe(`open@${String(blinkEveryMs.min + closedMs)}`);
  });

  it('sometimes blinks twice in a row', () => {
    const loop = harness([0, doubleBlinkChance - 0.01, 0.99]);
    loop.advance(blinkEveryMs.min + doubleBlinkAfterMs + closedMs);
    expect(loop.events.filter((event) => event.startsWith('shut'))).toHaveLength(2);
  });

  it('stops and leaves nothing scheduled', () => {
    const loop = harness([0.5, 0.99]);
    loop.stop();
    expect(loop.pending()).toBe(0);
    loop.advance(20_000);
    expect(loop.events).toEqual([]);
  });
});
