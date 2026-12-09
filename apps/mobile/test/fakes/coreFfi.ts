// Stands in for the native core in component and logic tests, which cannot load it. Only what the
// shared helpers call without their own mock lives here; a suite that needs more mocks the module.
// These addresses are test data: nothing exists at them.
export interface PadVaultRecord {
  chainId: bigint;
  safe: string;
  delay: string;
  steps: never[];
}

export function padVaults(chainId: bigint): PadVaultRecord[] {
  if (chainId !== 84532n) return [];
  return [1, 2, 3, 4].map((index) => ({
    chainId,
    safe: `0x${index.toString(16).padStart(40, '1')}`,
    delay: `0x${index.toString(16).padStart(40, '2')}`,
    steps: [],
  }));
}
