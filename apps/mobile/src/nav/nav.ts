import { parentOf } from './routes';

/** What the router offers the helper. The app binds it to Expo Router; tests bind a fake. */
export interface RouterPort {
  current(): string;
  push(route: string): void;
  /** Shows a screen that may already be in the stack by returning to it, as tab roots do. */
  navigate(route: string): void;
  pop(): void;
  replace(route: string): void;
  canGoBack(): boolean;
  /** Replaces the whole stack: the first route becomes the root, the rest are pushed in order. */
  reset(stack: readonly string[]): void;
}

export interface Nav {
  open(route: string): void;
  /** Opens a screen in place of this one. */
  replace(route: string): void;
  /** Returns to a screen already in the stack, or opens it. */
  goTo(route: string): void;
  /** Starts a flow from the current screen, remembering where it began so `finish` can return. */
  openFlow(flow: string, route: string): void;
  back(): void;
  /** The flow's own close control: back to where it began, with no result. */
  close(flow: string): void;
  /** Back to where the flow began, with a result that screen can show once. */
  finish(flow: string, result: string): void;
  /** The result a finished flow left, taken once. */
  takeResult(flow: string): string | null;
  resetTo(stack: readonly string[]): void;
}

/**
 * The only place the app changes screens. Back goes to the previous screen when there is one and
 * otherwise to the route's parent, so a stack that began at a link, a notification or a restore is
 * never a lone route.
 */
export function createNav(port: RouterPort): Nav {
  const origins = new Map<string, string>();
  const results = new Map<string, string>();

  function leave(flow: string): void {
    const origin = origins.get(flow) ?? parentOf(port.current()) ?? '/';
    origins.delete(flow);
    if (port.canGoBack()) port.pop();
    else port.replace(origin);
  }

  return {
    open(route) {
      port.push(route);
    },
    replace(route) {
      port.replace(route);
    },
    goTo(route) {
      port.navigate(route);
    },
    openFlow(flow, route) {
      origins.set(flow, port.current());
      port.push(route);
    },
    back() {
      if (port.canGoBack()) {
        port.pop();
        return;
      }
      const parent = parentOf(port.current());
      if (parent !== null) port.replace(parent);
    },
    close(flow) {
      leave(flow);
    },
    finish(flow, result) {
      results.set(flow, result);
      leave(flow);
    },
    takeResult(flow) {
      const result = results.get(flow) ?? null;
      results.delete(flow);
      return result;
    },
    resetTo(stack) {
      port.reset(stack);
    },
  };
}
