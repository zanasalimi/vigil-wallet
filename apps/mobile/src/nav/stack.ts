import { holdsSecret, isKnownRoute, needsParams } from './routes';

/** A saved stack is short: deep ones add nothing a person would miss, and the write stays small. */
export const maxSavedRoutes = 6;

/**
 * The routes worth keeping across a lock. Screens that hold a secret or a signing request are
 * dropped, and so are screens that need parameters and anything the route table does not know.
 */
export function stackToSave(routes: readonly string[]): string[] {
  return routes
    .filter((route) => isKnownRoute(route) && !holdsSecret(route) && !needsParams(route))
    .slice(-maxSavedRoutes);
}

/** What to rebuild after an unlock; always a stack that starts at Home and ends on a defined route. */
export function stackToRestore(saved: readonly string[]): string[] {
  const valid = saved.filter(
    (route) => isKnownRoute(route) && !holdsSecret(route) && !needsParams(route) && route !== '/',
  );
  return ['/', ...valid.slice(-maxSavedRoutes)];
}
