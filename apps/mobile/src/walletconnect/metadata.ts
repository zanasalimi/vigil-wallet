export interface WalletConnectMetadata {
  name: string;
  description: string;
  url: string;
  icons: string[];
}

/** What dapps are shown about this wallet. Without a configured public address there is none. */
export function walletConnectMetadata(url: string | null): WalletConnectMetadata | null {
  if (url === null) return null;
  return {
    name: 'Vigil',
    description: 'Self-custody wallet that checks what you sign.',
    url,
    icons: [],
  };
}
