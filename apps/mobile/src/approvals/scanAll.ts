export interface ScanTarget {
  load(): Promise<void>;
}

interface Scannable {
  address: string;
}

/**
 * Alerts match a flagged spender against the approvals the app has stored, so a wallet whose approvals were never
 * scanned would never get an alert. Every signing wallet is scanned, not only the one on screen.
 *
 * `addresses` is the fixed-size list the signer hands out for refreshes: the listed wallets padded with inert
 * addresses. Scanning every position keeps the number of requests the same for one wallet as for many, so the
 * network cannot count wallets. Only a signing wallet is scanned for real; the rest are throwaway scans that store
 * nothing.
 */
export async function scanWallets<A extends Scannable>(input: {
  accounts: readonly A[];
  addresses: readonly string[];
  forWallet: (account: A) => ScanTarget;
  forOther: (address: string) => ScanTarget;
}): Promise<void> {
  const targets = input.addresses.map((address) => {
    const account = input.accounts.find(
      (entry) => entry.address.toLowerCase() === address.toLowerCase(),
    );
    return account === undefined ? input.forOther(address) : input.forWallet(account);
  });
  await Promise.allSettled(targets.map((target) => target.load()));
}
