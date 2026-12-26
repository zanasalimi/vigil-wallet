import { linkInbox, pairingUriFromLink } from '../src/walletconnect/links';

const scenarioLink = /^[a-z][a-z0-9+.-]*:\/\/dev-scenario\?on=([01])$/i;

/**
 * A dapp on this phone opens `vigil://wc?uri=…`. The code is kept for the wallet to pair once it
 * is unlocked, and the router stays where it is: there is no screen for the link itself.
 *
 * Debug builds also take `vigil://dev-scenario?on=0|1` to switch the kit scenario; release builds
 * never reach that branch, so the link goes home like any other.
 *
 * Every other link from outside the app lands on home. A web page or another app must not be
 * able to open the send, reset, networks or backup screens, least of all with values filled in.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string | null {
  if (__DEV__) {
    const scenario = scenarioLink.exec(path);
    if (scenario?.[1] !== undefined) return `/dev-scenario?on=${scenario[1]}`;
  }
  const uri = pairingUriFromLink(path);
  if (uri === null) return '/';
  linkInbox.put(uri);
  return null;
}
