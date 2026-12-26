/** Where Back goes from a route that has nothing behind it, so a stack never starts at one screen. */
export const routeParents: Readonly<Record<string, string | null>> = {
  '/': null,
  '/approvals': '/',
  '/vault': '/',
  '/settings': '/',
  '/send': '/',
  '/scan': '/',
  '/receive': '/',
  '/token': '/',
  '/history': '/',
  '/alerts': '/',
  '/alert': '/alerts',
  '/wallet': '/settings',
  '/backup': '/settings',
  '/backup-file': '/backup',
  '/networks': '/settings',
  '/network': '/networks',
  '/verification': '/networks',
  '/protection': '/settings',
  '/connected-apps': '/settings',
  '/advanced-security': '/settings',
  '/second-password': '/advanced-security',
  '/second-password-new': '/second-password',
  '/second-password-set': '/advanced-security',
  '/second-wallet': '/advanced-security',
  '/change-password': '/settings',
  '/reset': '/settings',
  '/pair': '/vault',
  '/withdraw': '/vault',
  '/guardian': '/vault',
  '/replace': '/guardian',
  '/handover': '/vault',
  '/move-vault': '/vault',
  '/add-vault': '/vault',
  '/release': '/vault',
  '/guardian-restore': '/vault',
  '/recovery': '/',
};

/**
 * Routes whose screens hold a secret or a signing request. They are never written to the saved
 * stack: after an unlock the origin simply shows, with no message that something was closed.
 */
const secretRoutes: ReadonlySet<string> = new Set([
  '/backup-file',
  '/pair',
  '/handover',
  '/release',
  '/guardian-backup',
  '/guardian-restore',
  '/add-vault',
  '/migration-password',
  '/second-password-new',
  '/second-password-set',
  '/second-wallet',
  '/wc',
]);

/**
 * Routes that say nothing without their parameters: the saved stack keeps only paths, so one of
 * these would come back pointing at an item it no longer knows.
 */
const parameterRoutes: ReadonlySet<string> = new Set([
  '/token',
  '/alert',
  '/withdraw',
  '/guardian',
  '/replace',
  '/wallet',
]);

export function needsParams(route: string): boolean {
  return parameterRoutes.has(route);
}

export function isKnownRoute(route: string): boolean {
  return Object.hasOwn(routeParents, route);
}

export function holdsSecret(route: string): boolean {
  return secretRoutes.has(route);
}

/** Back target for a route: its parent, or Home for a route the table does not know. */
export function parentOf(route: string): string | null {
  if (Object.hasOwn(routeParents, route)) return routeParents[route] ?? null;
  return '/';
}

/** A route with query parameters; values are encoded so an address or a name cannot break the path. */
export function withParams(route: string, params: Readonly<Record<string, string>>): string {
  const query = Object.entries(params)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
  return query === '' ? route : `${route}?${query}`;
}
