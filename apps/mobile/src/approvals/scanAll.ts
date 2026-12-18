/**
 * Alerts match a flagged spender against the approvals the app has stored, so a wallet whose approvals were never
 * scanned would never get an alert. Every signing wallet is scanned, not only the one on screen.
 */
export async function scanSigningWallets<A>(
  accounts: readonly A[],
  controllerFor: (account: A) => { load(): Promise<void> },
): Promise<void> {
  await Promise.allSettled(accounts.map((account) => controllerFor(account).load()));
}
