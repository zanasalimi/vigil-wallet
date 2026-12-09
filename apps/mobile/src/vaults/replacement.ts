import type { PairStepResult } from '../../modules/signer';
import type { ReaderPair } from '../rpc/access';
import { updateVault, type PersonaData } from '../store/persona';
import type { Store } from '../store/store';
import { verifyVault } from './chainRead';
import type { VaultCore } from './core';
import type { VaultConfig } from './types';

/**
 * - `updated`: the chain shows the new guardian and both records now name it.
 * - `not-confirmed`: the chain still holds something else, for example a replacement that has not run or reverted.
 * - `unavailable`: the chain could not be read in a way both sources agree on.
 * - `refused`: the signer did not accept the change, so nothing was recorded.
 */
export type ReplacementOutcome = 'updated' | 'not-confirmed' | 'unavailable' | 'refused';

/**
 * Moves the stored guardian only after the chain shows the vault as it should be after a replacement.
 * The signer's pin goes first: it takes only what it staged when it signed, so a refusal leaves the app
 * record as stale as the pin and the next guardian request fails closed instead of drifting apart.
 */
export async function confirmGuardianReplacement(input: {
  pair: ReaderPair;
  vaultCore: Pick<VaultCore, 'readCalls' | 'verify'>;
  /** The vault as it should read once the replacement has run. */
  after: VaultConfig;
  guardianLabel: string;
  keepPin: (
    chainId: string,
    safe: string,
    guardian: string,
    canceller: string,
  ) => Promise<PairStepResult>;
  persona: Store<PersonaData>;
}): Promise<ReplacementOutcome> {
  const { after } = input;
  const check = await verifyVault(input.pair, input.vaultCore, after);
  if (check.kind === 'unavailable') return 'unavailable';
  if (check.kind === 'mismatch') return 'not-confirmed';
  const kept = await input.keepPin(
    String(after.chainId),
    after.safe,
    after.guardian,
    after.canceller,
  );
  if (kept.status !== 'ok') return 'refused';
  input.persona.set((data) =>
    updateVault(data, after.safe, (record) => ({
      ...record,
      config: after,
      guardianLabel: input.guardianLabel,
      handoverPending: true,
    })),
  );
  return 'updated';
}
