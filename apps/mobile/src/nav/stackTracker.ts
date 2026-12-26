export interface StackTracker {
  /** Called with the path each time the visible screen changes. */
  visit(path: string): void;
  get(): readonly string[];
  clear(): void;
}

/**
 * Follows the screens the person has opened, so the stack can be saved when the app locks. Going
 * back to the screen below the current one pops, as the router does.
 */
export function createStackTracker(): StackTracker {
  let stack: string[] = [];
  return {
    visit(path) {
      if (stack[stack.length - 1] === path) return;
      if (stack[stack.length - 2] === path) stack = stack.slice(0, -1);
      else stack = [...stack, path];
    },
    get: () => stack,
    clear() {
      stack = [];
    },
  };
}
