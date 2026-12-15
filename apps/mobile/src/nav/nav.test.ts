import { createNav, type RouterPort } from './nav';

function fakePort(start: string, history: string[] = []) {
  const stack = [...history, start];
  const calls: string[] = [];
  const port: RouterPort = {
    current: () => stack[stack.length - 1] ?? '/',
    push: (route) => {
      calls.push(`push ${route}`);
      stack.push(route);
    },
    navigate: (route) => {
      calls.push(`navigate ${route}`);
    },
    pop: () => {
      calls.push('pop');
      stack.pop();
    },
    replace: (route) => {
      calls.push(`replace ${route}`);
      stack[stack.length - 1] = route;
    },
    canGoBack: () => stack.length > 1,
    reset: (next) => {
      calls.push(`reset ${next.join(',')}`);
      stack.splice(0, stack.length, ...next);
    },
  };
  return { port, calls, stack };
}

describe('nav', () => {
  it('replaces the current screen and returns to a known one', () => {
    const { port, calls } = fakePort('/token', ['/']);
    const nav = createNav(port);
    nav.replace('/backup');
    nav.goTo('/settings');
    expect(calls).toEqual(['replace /backup', 'navigate /settings']);
  });

  it('goes back to the previous screen when there is one', () => {
    const { port, calls } = fakePort('/token', ['/']);
    createNav(port).back();
    expect(calls).toEqual(['pop']);
  });

  it('replaces a lone route with its parent from the table', () => {
    const { port, calls } = fakePort('/alert');
    createNav(port).back();
    expect(calls).toEqual(['replace /alerts']);
  });

  it('goes to Home from a route the table does not know', () => {
    const { port, calls } = fakePort('/somewhere-new');
    createNav(port).back();
    expect(calls).toEqual(['replace /']);
  });

  it('does nothing on Home with nothing behind it, so Android can leave the app', () => {
    const { port, calls } = fakePort('/');
    createNav(port).back();
    expect(calls).toEqual([]);
  });

  it('opens a route by pushing it', () => {
    const { port, calls } = fakePort('/');
    createNav(port).open('/receive');
    expect(calls).toEqual(['push /receive']);
  });

  it('finishes a flow back at the screen that started it and leaves its result once', () => {
    const { port, stack } = fakePort('/token', ['/']);
    const nav = createNav(port);
    nav.openFlow('send', '/send');
    nav.finish('send', 'sent');
    expect(stack).toEqual(['/', '/token']);
    expect(nav.takeResult('send')).toBe('sent');
    expect(nav.takeResult('send')).toBeNull();
  });

  it('closes a flow that began a stack on its own by replacing it with its parent', () => {
    const { port, calls } = fakePort('/pair');
    createNav(port).close('pair');
    expect(calls).toEqual(['replace /vault']);
  });

  it('closing leaves no result', () => {
    const { port } = fakePort('/', []);
    const nav = createNav(port);
    nav.openFlow('send', '/send');
    nav.close('send');
    expect(nav.takeResult('send')).toBeNull();
  });

  it('resets the stack in one call', () => {
    const { port, calls } = fakePort('/');
    createNav(port).resetTo(['/', '/settings']);
    expect(calls).toEqual(['reset /,/settings']);
  });
});
