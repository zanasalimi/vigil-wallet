import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';

import { linkInbox, pairingUriFromLink } from '../src/walletconnect/links';

/**
 * Where `vigil://wc?uri=…` lands when the router sees it before the native intent hook does.
 * The code waits in the inbox for the unlocked wallet, and the screen goes straight home.
 */
export default function WalletConnectLinkRoute() {
  const { uri } = useLocalSearchParams<{ uri?: string }>();
  const code = typeof uri === 'string' ? pairingUriFromLink(uri) : null;
  useEffect(() => {
    if (code !== null) linkInbox.put(code);
  }, [code]);
  return <Redirect href="/" />;
}
