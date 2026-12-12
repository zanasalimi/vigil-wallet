import { handleWake, type WakeDeps } from './wake';

export const wakeTaskName = 'vigil-wake';

// The OS lets a background task run for about 30 seconds; stopping earlier leaves room to
// return a result before it ends the process.
export const wakeBudgetMs = 25_000;

export type WakeOutcome = 'notified' | 'quiet' | 'failed';

/** The part of expo-task-manager the app uses. */
export interface TaskManagerModule {
  defineTask(name: string, executor: () => Promise<number>): void;
}

/** What iOS is told when the task ends; the values belong to expo-notifications. */
export interface TaskResults {
  NewData: number;
  NoData: number;
  Failed: number;
}

class RetryOutsideBudget extends Error {}

export interface WakeRun {
  /** Builds the handler's inputs, or returns null when this build has nothing to match against. */
  load(): Promise<WakeDeps | null>;
  /** While the app is open the foreground handler does this work, so the task steps aside. */
  isForeground(): boolean;
}

/**
 * Runs one wake inside the OS time budget. Nothing a push carried reaches it, and nothing
 * persona-specific is read, so the work is the same in both personas. Whatever goes wrong,
 * the user sees nothing: the foreground poll catches up on the next open.
 */
export async function runWakeWithinBudget(run: WakeRun): Promise<WakeOutcome> {
  if (run.isForeground()) return 'quiet';
  const progress = { notified: false, expired: false };
  const work = (async () => {
    const deps = await run.load();
    if (deps === null) return;
    await handleWake({
      ...deps,
      notify: async () => {
        if (progress.expired) return;
        await deps.notify();
        progress.notified = true;
      },
      // The retry the spec allows after 30 seconds would outlive the task; the next wake or
      // the foreground poll is the retry.
      sleep: () => Promise.reject(new RetryOutsideBudget()),
    });
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => {
      progress.expired = true;
      resolve('late');
    }, wakeBudgetMs);
  });
  try {
    const first = await Promise.race([work.then(() => 'done' as const), deadline]);
    if (first === 'late') {
      // The work may still reject after the deadline; nobody is waiting for it.
      work.catch(() => undefined);
      return 'failed';
    }
    return progress.notified ? 'notified' : 'quiet';
  } catch {
    return 'failed';
  } finally {
    clearTimeout(timer);
  }
}

export interface WakeTaskOptions extends WakeRun {
  taskManager: TaskManagerModule;
  results: TaskResults;
}

/**
 * Defines the background notification task. The executor takes no arguments on purpose: the
 * push payload is never read.
 */
export function defineWakeTask(options: WakeTaskOptions): void {
  const { results } = options;
  options.taskManager.defineTask(wakeTaskName, async () => {
    const outcome = await runWakeWithinBudget(options);
    if (outcome === 'notified') return results.NewData;
    return outcome === 'failed' ? results.Failed : results.NoData;
  });
}
