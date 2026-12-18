import type { WakeDeps } from './wake';
import {
  defineWakeTask,
  runWakeWithinBudget,
  wakeBudgetMs,
  wakeTaskName,
  type TaskManagerModule,
} from './backgroundTask';

const good = { kind: 'ok', added: 1, restarted: false } as const;

function deps(overrides: Partial<WakeDeps> = {}) {
  const notified: unknown[][] = [];
  const value: WakeDeps = {
    sync: () => Promise.resolve(good),
    fresh: () => [
      {
        id: '1',
        chainId: 1,
        address: '0x52908400098527886E0F7030069857D2E4169EE7',
        kind: 'hacked_list',
        severity: 'red',
        blockNumber: 1n,
        publishedAtMs: 1,
        facts: {},
      },
    ],
    preferences: () => ({ hack: true, activity: true }),
    matches: () => Promise.resolve(true),
    notify: (...args: unknown[]) => {
      notified.push(args);
      return Promise.resolve();
    },
    sleep: () => Promise.resolve(),
    ...overrides,
  };
  return { value, notified };
}

afterEach(() => {
  jest.useRealTimers();
});

describe('runWakeWithinBudget', () => {
  it('notifies once on a match and reports it', async () => {
    const { value, notified } = deps();
    const outcome = await runWakeWithinBudget({
      load: () => Promise.resolve(value),
      isForeground: () => false,
    });
    expect(outcome).toBe('notified');
    expect(notified).toEqual([[]]);
  });

  it('stays quiet when nothing matches', async () => {
    const { value, notified } = deps({ matches: () => Promise.resolve(false) });
    const outcome = await runWakeWithinBudget({
      load: () => Promise.resolve(value),
      isForeground: () => false,
    });
    expect(outcome).toBe('quiet');
    expect(notified).toEqual([]);
  });

  it('does nothing when the build has no install sources', async () => {
    const outcome = await runWakeWithinBudget({
      load: () => Promise.resolve(null),
      isForeground: () => false,
    });
    expect(outcome).toBe('quiet');
  });

  it('leaves the work to the foreground handler while the app is open', async () => {
    const load = jest.fn(() => Promise.resolve(deps().value));
    const outcome = await runWakeWithinBudget({ load, isForeground: () => true });
    expect(outcome).toBe('quiet');
    expect(load).not.toHaveBeenCalled();
  });

  it('does not retry after a failed fetch, because the OS will not wait 30 seconds', async () => {
    const sync = jest.fn(() => Promise.resolve({ kind: 'failed', reason: 'offline' } as const));
    const { value, notified } = deps({
      sync,
      sleep: () => Promise.reject(new Error('would sleep')),
    });
    const outcome = await runWakeWithinBudget({
      load: () => Promise.resolve(value),
      isForeground: () => false,
    });
    expect(outcome).toBe('failed');
    expect(sync).toHaveBeenCalledTimes(1);
    expect(notified).toEqual([]);
  });

  it('reports failure and shows nothing when loading throws', async () => {
    const outcome = await runWakeWithinBudget({
      load: () => Promise.reject(new Error('store unreadable')),
      isForeground: () => false,
    });
    expect(outcome).toBe('failed');
  });

  it('gives up at the budget and never notifies after it', async () => {
    jest.useFakeTimers();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { value, notified } = deps({
      sync: async () => {
        await gate;
        return good;
      },
    });
    const pending = runWakeWithinBudget({
      load: () => Promise.resolve(value),
      isForeground: () => false,
    });
    await jest.advanceTimersByTimeAsync(wakeBudgetMs);
    await expect(pending).resolves.toBe('failed');
    release();
    await jest.advanceTimersByTimeAsync(1);
    expect(notified).toEqual([]);
  });

  it('keeps the budget under what the OS grants a background task', () => {
    expect(wakeBudgetMs).toBeLessThan(30_000);
  });
});

describe('defineWakeTask', () => {
  const results = { NewData: 0, NoData: 1, Failed: 2 };

  function manager() {
    let executor: (() => Promise<number>) | null = null;
    const module: TaskManagerModule = {
      defineTask: (name, run) => {
        expect(name).toBe(wakeTaskName);
        executor = run;
      },
    };
    return { module, run: () => executor?.() };
  }

  it('defines the task under its name and ignores whatever the push carried', async () => {
    const { module, run } = manager();
    const load = jest.fn(() => Promise.resolve(deps().value));
    defineWakeTask({ taskManager: module, results, load, isForeground: () => false });
    await expect(run()).resolves.toBe(results.NewData);
    expect(load).toHaveBeenCalledWith();
  });

  it('maps a quiet wake to no data and a failure to failed', async () => {
    const quiet = manager();
    defineWakeTask({
      taskManager: quiet.module,
      results,
      load: () => Promise.resolve(null),
      isForeground: () => false,
    });
    await expect(quiet.run()).resolves.toBe(results.NoData);

    const failing = manager();
    defineWakeTask({
      taskManager: failing.module,
      results,
      load: () => Promise.reject(new Error('x')),
      isForeground: () => false,
    });
    await expect(failing.run()).resolves.toBe(results.Failed);
  });
});
