import { createTapInbox } from './tapInbox';

describe('tapInbox', () => {
  it('holds a tap until the wallet takes it, once', () => {
    const inbox = createTapInbox();
    expect(inbox.take()).toBe(false);
    inbox.put();
    inbox.put();
    expect(inbox.take()).toBe(true);
    expect(inbox.take()).toBe(false);
  });

  it('tells a subscriber right away and stops after unsubscribe', () => {
    const inbox = createTapInbox();
    const seen = jest.fn();
    const stop = inbox.subscribe(seen);
    inbox.put();
    expect(seen).toHaveBeenCalledTimes(1);
    stop();
    inbox.put();
    expect(seen).toHaveBeenCalledTimes(1);
  });
});
