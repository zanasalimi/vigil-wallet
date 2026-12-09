import type { Address } from 'viem';

import type { PairRecoverResult, RecoveredGuardianVault } from '../../modules/signer';
import { shuffled } from '../vaults/padding';
import { withDecoyCandidates } from '../vaults/recovery';
import type { VaultCandidate, VaultVerification } from '../wallet/native';

export type GuardianRestore =
  'pinned' | 'declined' | 'not-a-vault' | 'unreadable' | 'full' | 'refused';

export interface GuardianRestoreDeps {
  /** The chain the pad vaults are read on, so every persona makes the same reads. */
  chainId: number;
  verify: (
    candidate: VaultCandidate,
    account: Address,
    role: 'guardian',
  ) => Promise<VaultVerification>;
  pairRecoverGuardian: (
    chainId: string,
    vault: RecoveredGuardianVault,
    snapshot: string[],
  ) => Promise<PairRecoverResult>;
  shuffle?: <T>(items: readonly T[]) => T[];
}

/**
 * A guardian phone restored from its words or file finds its vault again from the code the main phone shows.
 * The scanned address is only a name: the chain says who the owners are, the core accepts the reads, and the
 * signer has the user vouch for the other key before it keeps anything. The scanned address is read together
 * with pad vaults, in a random order, so the number and order of reads is the same whether or not it is a vault.
 */
export async function restoreGuardianVault(
  deps: GuardianRestoreDeps,
  scanned: VaultCandidate,
  account: Address,
): Promise<GuardianRestore> {
  const { checked } = withDecoyCandidates([scanned], deps.chainId);
  const answers: VaultVerification[] = [];
  const shuffle = deps.shuffle ?? shuffled;
  await Promise.all(
    shuffle([...checked.keys()]).map(async (at) => {
      const entry = checked[at];
      if (entry !== undefined) answers[at] = await deps.verify(entry, account, 'guardian');
    }),
  );
  const found = answers[0];
  if (found?.kind !== 'verified') {
    return answers.some((answer) => answer.kind === 'unreadable') ? 'unreadable' : 'not-a-vault';
  }
  const result = await deps.pairRecoverGuardian(
    String(scanned.chainId),
    {
      safe: found.safe,
      delay: found.delay,
      canceller: found.canceller,
      owner: found.owner,
      cooldownSecs: found.cooldownSecs,
    },
    [...found.evidence],
  );
  if (result.status === 'pinned') return 'pinned';
  if (result.status === 'declined') return 'declined';
  return result.reason === 'vaults_full' ? 'full' : 'refused';
}
