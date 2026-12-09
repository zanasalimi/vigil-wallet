import { createPromptBus } from './promptBus';

const requester = { kind: 'dapp', domain: 'app.example.org', verified: true } as const;
const question = {
  requester,
  subject: 'transaction',
  chainId: 1,
  assets: [],
  previous: null,
} as const;

describe('prompt bus', () => {
  it('shows one question at a time and resolves it once', async () => {
    const bus = createPromptBus();
    const first = bus.prompts.askIntent(question);
    const second = bus.prompts.askIntent(question);
    const head = bus.current();
    expect(head?.kind).toBe('intent');
    if (head?.kind !== 'intent') throw new Error('expected an intent question');
    head.answer({ kind: 'not_sure' });
    head.answer({ kind: 'sign_in' });
    expect(await first).toEqual({ kind: 'not_sure' });
    expect(bus.current()).not.toBe(head);
    const next = bus.current();
    if (next?.kind !== 'intent') throw new Error('expected the second question');
    next.answer(null);
    expect(await second).toBeNull();
    expect(bus.current()).toBeNull();
  });

  it('tells subscribers when the question changes', async () => {
    const bus = createPromptBus();
    const seen = jest.fn();
    const stop = bus.subscribe(seen);
    const done = bus.prompts.implementationChanged();
    expect(seen).toHaveBeenCalledTimes(1);
    const head = bus.current();
    if (head?.kind !== 'changed') throw new Error('expected the changed notice');
    head.answer();
    await done;
    expect(seen).toHaveBeenCalledTimes(2);
    stop();
    void bus.prompts.mismatch({ requester, intent: { kind: 'not_sure' } });
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it('carries the mismatch answer back', async () => {
    const bus = createPromptBus();
    const result = bus.prompts.mismatch({ requester, intent: { kind: 'not_sure' } });
    const head = bus.current();
    if (head?.kind !== 'mismatch') throw new Error('expected a mismatch question');
    head.answer('change');
    expect(await result).toBe('change');
  });

  it('closes every open question when the wallet locks, as a refusal to answer', async () => {
    const bus = createPromptBus();
    const intent = bus.prompts.askIntent(question);
    const mismatch = bus.prompts.mismatch({ requester, intent: { kind: 'sign_in' } });
    const changed = bus.prompts.implementationChanged();
    bus.cancelAll();
    expect(await intent).toBeNull();
    expect(await mismatch).toBe('close');
    await changed;
    expect(bus.current()).toBeNull();
  });
});
