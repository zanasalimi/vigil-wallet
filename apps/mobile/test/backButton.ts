import { BackHandler } from 'react-native';

type Handler = () => boolean | null | undefined;

/**
 * Stands in for the Android Back button: the handler registered last runs first and a `true` stops
 * the rest, as the real stack does. Call it in a test and `jest.restoreAllMocks` undoes it.
 */
export function mockBackButton(): () => boolean {
  const handlers: Handler[] = [];
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_name, handler) => {
    const run: Handler = () => handler(undefined as never);
    handlers.push(run);
    return {
      remove: () => {
        const at = handlers.indexOf(run);
        if (at >= 0) handlers.splice(at, 1);
      },
    };
  });
  return () => {
    for (let at = handlers.length - 1; at >= 0; at -= 1) {
      if (handlers[at]?.() === true) return true;
    }
    return false;
  };
}
