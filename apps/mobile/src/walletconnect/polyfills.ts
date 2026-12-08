// The WalletConnect client expects browser globals: crypto.getRandomValues, URL, Buffer,
// TextEncoder, atob and btoa. This module must be the first import of anything that loads
// the client, so it is imported only from the adapter, which the app loads after unlock.
import '@walletconnect/react-native-compat';
