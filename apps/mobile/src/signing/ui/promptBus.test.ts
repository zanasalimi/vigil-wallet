import { createPromptBus } from './promptBus';

const question = {
  requester: { kind: 'dapp', domain: 'app.example.org', verified: true },
  chainId: 1,
  token: '0x2222222222222222222222222222222222222222',
  spender: '0x3333333333333333333333333333333333333333',
  symbol: 'USDC',
  decimals: 6,
  stated: null,
  balance: 5n,
  isBroad: () => true,
} as const;

describe('prompt bus', () => {
  it('shows one question at a time and resolves it once', async () => {
    const bus = createPromptBus();
    const first = bus.prompts.limitApproval(question);
    const second = bus.prompts.limitApproval(question);
    const head = bus.current();
    expect(head?.kind).toBe('limit');
    if (head?.kind !== 'limit') throw new Error('expected a limit question');
    head.answer({ kind: 'unlimited' });
    head.answer({ kind: 'exact', amount: 1n });
    expect(await first).toEqual({ kind: 'unlimited' });
    expect(bus.current()).not.toBe(head);
    const next = bus.current();
    if (next?.kind !== 'limit') throw new Error('expected the second question');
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
    void bus.prompts.implementationChanged();
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it('closes every open question when the wallet locks, as a refusal to answer', async () => {
    const bus = createPromptBus();
    const limit = bus.prompts.limitApproval(question);
    const changed = bus.prompts.implementationChanged();
    bus.cancelAll();
    expect(await limit).toBeNull();
    await changed;
    expect(bus.current()).toBeNull();
  });
});
