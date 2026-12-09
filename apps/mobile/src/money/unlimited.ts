/**
 * Amounts at or above this are what apps send to mean "no limit". It matches the core, which
 * treats any amount wider than 128 bits as unlimited whatever the token or standard, so the
 * approvals list and the signing sheet agree.
 */
export const unlimitedFloor = 2n ** 128n;

export function isUnlimitedAmount(amount: bigint): boolean {
  return amount >= unlimitedFloor;
}
