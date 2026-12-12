import type { Address } from 'viem';

import type { Vault } from '../vault/vault';
import { updateVault, type PersonaData } from '../store/persona';
import type { Store } from '../store/store';

/**
 * The vault code the new guardian scans to take the vault on, or null if the signer cannot make it
 * now. The signer builds it again from its own pin and pairing every time, so it can be shown as
 * often as needed until the guardian has taken the vault on.
 */
export async function loadHandover(
  pairing: Pick<Vault, 'pairMove'>,
  chainId: number,
  safe: Address,
): Promise<readonly string[] | null> {
  const moved = await pairing.pairMove(String(chainId), safe);
  return moved.status === 'ok' ? moved.parts : null;
}

/** The user saw the guardian show the vault, so the vault screen stops asking for the code. */
export function confirmHandover(persona: Store<PersonaData>, safe: Address): void {
  persona.set((data) =>
    updateVault(data, safe, (record) => ({ ...record, handoverPending: false })),
  );
}
