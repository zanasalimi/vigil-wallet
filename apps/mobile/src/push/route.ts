export type TapRoute = '/' | '/alerts';

/**
 * Where a tapped wake leads. The push carries nothing, so only the install mode decides: a
 * guardian phone has one screen, which reads its vault queue itself, and a wallet phone shows
 * the alerts its own match produced.
 */
export function routeForTap(mode: 'wallet' | 'guardian'): TapRoute {
  return mode === 'guardian' ? '/' : '/alerts';
}
