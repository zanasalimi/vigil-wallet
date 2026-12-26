import { createGate, gateFor } from './gate';

function deferred() {
  let release: () => void = () => undefined;
  const done = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { done, release };
}

describe('gate', () => {
  it('never lets more than the limit run at once and runs every task', async () => {
    const gate = createGate(2);
    let running = 0;
    let peak = 0;
    const finished: number[] = [];
    const holds = Array.from({ length: 5 }, deferred);
    const tasks = holds.map((hold, at) =>
      gate.run(async () => {
        running += 1;
        peak = Math.max(peak, running);
        await hold.done;
        running -= 1;
        finished.push(at);
        return at;
      }),
    );
    await Promise.resolve();
    expect(running).toBe(2);
    for (const hold of holds) {
      hold.release();
      await Promise.resolve();
    }
    expect(await Promise.all(tasks)).toEqual([0, 1, 2, 3, 4]);
    expect(peak).toBe(2);
    expect(finished).toHaveLength(5);
  });

  it('frees the slot when a task throws', async () => {
    const gate = createGate(1);
    await expect(gate.run(() => Promise.reject(new Error('x')))).rejects.toThrow('x');
    expect(await gate.run(() => Promise.resolve('next'))).toBe('next');
  });

  it('hands every caller of one backend the same gate', () => {
    const backend = () => Promise.resolve();
    expect(gateFor(backend)).toBe(gateFor(backend));
    expect(gateFor(backend)).not.toBe(gateFor(() => Promise.resolve()));
  });
});
