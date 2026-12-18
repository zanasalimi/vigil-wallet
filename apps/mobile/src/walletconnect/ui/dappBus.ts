import type { ManagerUi, ReviewResult } from '../manager';
import { approvedCopy, lockNoticeCopy, toastCopy } from '../copy';
import type { ProposalAssessment, ProposalInput } from '../proposal';
import type { RefusalInfo, WatchAssetPrompt } from '../requests';

export type DappPrompt =
  | {
      kind: 'proposal';
      assessment: ProposalAssessment;
      proposal: ProposalInput;
      answer: (result: ReviewResult) => void;
    }
  /** The app was paired and Vigil is waiting for its proposal, so the wait shows. */
  | { kind: 'checking'; cancel: () => void }
  | { kind: 'refusal'; info: RefusalInfo; answer: () => void }
  | { kind: 'watch'; prompt: WatchAssetPrompt; answer: (choice: 'add' | 'cancel') => void };

/** The capsule that closes a granted approval: who, how much, and that it is done. */
export interface DoneIsland {
  caption: string;
  message: string;
  trailing: string;
  /** The checked address, for the site's logo tile. */
  domain: string;
}

export interface DappBus {
  ui: ManagerUi;
  /** The card on screen, or null. Later ones wait their turn. */
  current(): DappPrompt | null;
  /** The toast text on screen, or null. */
  toast(): string | null;
  /** The done island on screen, or null. */
  island(): DoneIsland | null;
  clearIsland(): void;
  /** Shows a plain message in the toast, for what did not come from the manager. */
  notify(message: string): void;
  clearToast(): void;
  /**
   * Called once a persona unlocks, with a key for who it is (null when that is unknown). The
   * notice held at lock is shown only to the persona that was locked and dropped otherwise, so
   * the other persona sees nothing of it.
   */
  releaseNotices(persona: string | null): void;
  /** Declines everything waiting: the wallet locked and nothing may stay open. */
  cancelAll(): void;
  subscribe(listener: () => void): () => void;
}

/**
 * Turns what the WalletConnect manager asks into one on-screen card at a time. Each card
 * resolves exactly once, so a double tap cannot answer it twice.
 */
export function createDappBus(): DappBus {
  const queue: { prompt: DappPrompt; cancel: () => void }[] = [];
  const listeners = new Set<() => void>();
  let toastText: string | null = null;
  let island: DoneIsland | null = null;
  let held: { persona: string | null; text: string } | null = null;
  let unlocked: string | null = null;
  // Set by a lock, cleared by the next unlock; late toasts from withdrawn requests are dropped.
  let locked = false;
  const changed = () => {
    listeners.forEach((listener) => {
      listener();
    });
  };

  function enqueue<T>(cancelled: T, make: (answer: (value: T) => void) => DappPrompt): Promise<T> {
    return new Promise<T>((resolve) => {
      let used = false;
      const answer = (value: T) => {
        if (used) return;
        used = true;
        queue.splice(queue.indexOf(entry), 1);
        resolve(value);
        changed();
      };
      const entry = {
        prompt: make(answer),
        cancel: () => {
          answer(cancelled);
        },
      };
      queue.push(entry);
      changed();
    });
  }

  return {
    ui: {
      reviewProposal: (assessment, proposal) =>
        enqueue<ReviewResult>({ decision: 'cancel' }, (answer) => ({
          kind: 'proposal',
          assessment,
          proposal,
          answer,
        })),
      showRefusal: (info) =>
        enqueue<undefined>(undefined, (answer) => ({
          kind: 'refusal',
          info,
          answer: () => {
            answer(undefined);
          },
        })),
      confirmWatchAsset: (prompt) =>
        enqueue<'add' | 'cancel'>('cancel', (answer) => ({ kind: 'watch', prompt, answer })),
      checkingApp(onCancel) {
        const entry = {
          prompt: {
            kind: 'checking' as const,
            cancel: () => {
              onCancel();
              dismiss();
            },
          },
          cancel: () => {
            dismiss();
          },
        };
        function dismiss() {
          const at = queue.indexOf(entry);
          if (at < 0) return;
          queue.splice(at, 1);
          changed();
        }
        queue.push(entry);
        changed();
        return dismiss;
      },
      declinedOnLock(domains, unnamed = 0) {
        held = { persona: unlocked, text: lockNoticeCopy(domains, unnamed) };
      },
      approved({ domain, amount }) {
        if (locked) return;
        island = {
          caption: approvedCopy.caption,
          message: approvedCopy.detail(domain, amount),
          trailing: approvedCopy.done,
          domain,
        };
        changed();
      },
      toast(code, domain, detail) {
        if (locked) return;
        toastText = toastCopy(code, domain, detail);
        changed();
      },
    },
    current: () => queue[0]?.prompt ?? null,
    toast: () => toastText,
    island: () => island,
    clearIsland() {
      island = null;
      changed();
    },
    notify(message) {
      toastText = message;
      changed();
    },
    releaseNotices(persona) {
      const notice = held;
      held = null;
      unlocked = persona;
      locked = false;
      if (notice === null || persona === null || notice.persona !== persona) return;
      toastText = notice.text;
      changed();
    },
    clearToast() {
      toastText = null;
      changed();
    },
    cancelAll() {
      locked = true;
      toastText = null;
      island = null;
      changed();
      [...queue].forEach((entry) => {
        entry.cancel();
      });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
