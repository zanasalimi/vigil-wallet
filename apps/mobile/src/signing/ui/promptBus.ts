import type { IntentInput } from '../../../modules/signer';
import type { IntentQuestion, LimitChoice, LimitQuestion, SigningPrompts } from '../prompts';
import type { DappRequester } from '../types';

export type PendingPrompt =
  | { kind: 'intent'; question: IntentQuestion; answer: (intent: IntentInput | null) => void }
  | { kind: 'limit'; question: LimitQuestion; answer: (choice: LimitChoice | null) => void }
  | {
      kind: 'mismatch';
      requester: DappRequester;
      intent: IntentInput;
      answer: (choice: 'change' | 'close') => void;
    }
  | { kind: 'changed'; answer: () => void };

export interface PromptBus {
  prompts: SigningPrompts;
  /** The question on screen, or null. Later questions wait their turn. */
  current(): PendingPrompt | null;
  /** Closes every question without an answer: the wallet locked and nothing may stay open. */
  cancelAll(): void;
  subscribe(listener: () => void): () => void;
}

/**
 * Turns the signing service's questions into one on-screen card at a time. Each question
 * resolves exactly once, so a double tap on a card cannot answer it twice.
 */
export function createPromptBus(): PromptBus {
  const queue: PendingPrompt[] = [];
  const listeners = new Set<() => void>();
  const changed = () => {
    listeners.forEach((listener) => {
      listener();
    });
  };

  function ask<T>(build: (answer: (value: T) => void) => PendingPrompt): Promise<T> {
    return new Promise<T>((resolve) => {
      let used = false;
      const prompt = build((value) => {
        if (used) return;
        used = true;
        queue.splice(queue.indexOf(prompt), 1);
        resolve(value);
        changed();
      });
      queue.push(prompt);
      changed();
    });
  }

  return {
    prompts: {
      askIntent: (question) => ask((answer) => ({ kind: 'intent', question, answer })),
      limitApproval: (question) => ask((answer) => ({ kind: 'limit', question, answer })),
      mismatch: (request) => ask((answer) => ({ kind: 'mismatch', ...request, answer })),
      implementationChanged: () =>
        ask<undefined>((answer) => ({
          kind: 'changed',
          answer: () => {
            answer(undefined);
          },
        })).then(() => undefined),
    },
    current: () => queue[0] ?? null,
    cancelAll() {
      [...queue].forEach((prompt) => {
        switch (prompt.kind) {
          case 'intent':
          case 'limit':
            prompt.answer(null);
            break;
          case 'mismatch':
            prompt.answer('close');
            break;
          case 'changed':
            prompt.answer();
            break;
        }
      });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
