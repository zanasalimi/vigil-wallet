import { linkInbox, pairingUriFromLink } from '../src/walletconnect/links';

/**
 * A dapp on this phone opens `vigil://wc?uri=…`. The code is kept for the wallet to pair once it
 * is unlocked, and the router stays where it is: there is no screen for the link itself.
 *
 * Every other link from outside the app lands on home. A web page or another app must not be
 * able to open the send, reset, networks or backup screens, least of all with values filled in.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string | null {
  const uri = pairingUriFromLink(path);
  if (uri === null) return '/';
  linkInbox.put(uri);
  return null;
}
