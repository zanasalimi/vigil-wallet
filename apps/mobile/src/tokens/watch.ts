import type { DiscoveredToken, PersonaData } from '../store/persona';
import { tokenKey } from '../store/persona';

export type WatchedToken = DiscoveredToken;

/**
 * Records a token an app asked Vigil to track. It starts hidden, because the app's say-so is not
 * a reason to show anything, and an earlier choice of the user's is never undone.
 */
export function addWatchedToken(data: PersonaData, token: WatchedToken): PersonaData {
  const key = tokenKey(token.chainId, token.address);
  const known = data.discovered.some((entry) => tokenKey(entry.chainId, entry.address) === key);
  return {
    ...data,
    discovered: known ? data.discovered : [...data.discovered, token],
    tokenChoices:
      key in data.tokenChoices ? data.tokenChoices : { ...data.tokenChoices, [key]: 'hidden' },
  };
}
