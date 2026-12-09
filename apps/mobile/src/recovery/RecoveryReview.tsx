import type { Address } from 'viem';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { flaggedRows } from '../approvals/banner';
import { useApprovals } from '../approvals/useApprovals';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { FocusedHeading } from '../components/FocusedHeading';
import { Skeleton, SkeletonGroup } from '../components/Skeleton';
import { recoveryCopy } from '../copy/recovery';
import { DuressSetup } from '../duress/DuressSetup';
import { Screen } from '../screens/Screen';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import type { VaultCandidate, VaultVerification } from '../wallet/native';
import type { WalletAccount } from '../wallet/services';
import { saveVault } from '../store/persona';
import {
  expirationSecs as recoveredExpirationSecs,
  guardianStanding,
  withDecoyCandidates,
} from '../vaults/recovery';
import { shuffled } from '../vaults/padding';
import { vaultChainId } from '../vaults/useVault';
import { VaultSources, type CameraAccess } from './VaultSources';
import { AddressText } from '../components/AddressText';

export interface RecoveryReviewProps {
  account: WalletAccount;
  /** Vaults the backup listed, a guardian code gave or the user pasted; each is verified before it shows. */
  candidates: readonly VaultCandidate[];
  /** Null in a build with no camera; the vault step then only takes a pasted address. */
  camera?: CameraAccess | null;
  onApprovals: () => void;
  onGuardian: () => void;
  onFinish: () => void;
}

const steps = ['vault', 'approvals', 'queue', 'protections'] as const;
type VaultResult = 'checking' | 'found' | 'unconfirmed' | 'missing' | 'not-checked';

/**
 * Shown once after a restore. It never blocks the wallet: every step can be skipped and
 * nothing in it needs the backend.
 */
export function RecoveryReview({
  account,
  candidates,
  camera = null,
  onApprovals,
  onGuardian,
  onFinish,
}: RecoveryReviewProps) {
  const wallet = useWallet();
  const [index, setIndex] = useState(0);
  const [added, setAdded] = useState<readonly VaultCandidate[]>([]);
  const named = useMemo(() => [...candidates, ...added], [candidates, added]);
  const vault = useVaultCheck(named, account);
  const step = steps[index] ?? 'vault';
  const last = index === steps.length - 1;

  const advance = () => {
    if (!last) {
      setIndex(index + 1);
      return;
    }
    wallet.persona.set((data) => ({ ...data, recoveryPending: false }));
    onFinish();
  };

  return (
    <Screen title={recoveryCopy.title}>
      <ScrollView contentContainerStyle={styles.content}>
        <AppText variant="footnote" color="secondary">
          {recoveryCopy.step(index + 1, steps.length)}
        </AppText>
        {step === 'vault' ? (
          <VaultStep
            result={vault.result}
            guardian={vault.guardian}
            retry={vault.retry}
            onConfirm={vault.confirm}
            camera={camera}
            onAdd={(candidate) => {
              setAdded((list) =>
                list.some((entry) => sameVault(entry, candidate)) ? list : [...list, candidate],
              );
            }}
          />
        ) : null}
        {step === 'approvals' ? <ApprovalsStep account={account} onOpen={onApprovals} /> : null}
        {step === 'queue' ? (
          <QueueStep hasVault={vault.result === 'found'} onGuardian={onGuardian} />
        ) : null}
        {step === 'protections' ? <ProtectionsStep /> : null}
        <View style={styles.actions}>
          <Button
            label={last ? recoveryCopy.done : recoveryCopy.next}
            onPress={advance}
            testID="recovery-next"
          />
          {last ? null : (
            <Button
              label={recoveryCopy.skip}
              variant="secondary"
              onPress={advance}
              testID="recovery-skip"
            />
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

type Found = Extract<VaultVerification, { kind: 'verified' }>;

const sameVault = (a: VaultCandidate, b: VaultCandidate): boolean =>
  a.chainId === b.chainId && a.safe.toLowerCase() === b.safe.toLowerCase();

function useVaultCheck(candidates: readonly VaultCandidate[], account: WalletAccount) {
  const wallet = useWallet();
  const { native, pairedGuardian } = wallet;
  const paired = useStore(pairedGuardian, (value) => value);
  const [verified, setVerified] = useState<{ found: Found; chainId: number } | null>(null);
  const [confirmed, setConfirmed] = useState<readonly Address[]>([]);
  // The vault the signer pinned, which it only does after the core accepted the reads and the guardian was vouched for.
  const [pinned, setPinned] = useState<Address | null>(null);
  const [outcome, setOutcome] = useState<'checking' | 'verified' | 'missing' | 'not-checked'>(
    'checking',
  );

  const run = useCallback(() => {
    if (native.verifyVault === null) {
      setOutcome('not-checked');
      return;
    }
    setOutcome('checking');
    const verify = native.verifyVault;
    // Every persona checks the same number of addresses, the missing ones being decoys, so the
    // reads do not tell a persona that holds a vault from one that holds none.
    const { checked, real } = withDecoyCandidates(candidates, vaultChainId);
    // Issued in a random order, so position tells nothing about which address is real.
    const answers: Awaited<ReturnType<typeof verify>>[] = [];
    void Promise.all(
      shuffled([...checked.keys()]).map(async (at) => {
        const candidate = checked[at];
        if (candidate !== undefined) answers[at] = await verify(candidate, account.address);
      }),
    )
      .then(() => {
        const own = answers.slice(0, real);
        const at = own.findIndex((answer) => answer.kind === 'verified');
        const found = own[at];
        const source = checked[at];
        if (found?.kind === 'verified' && source !== undefined) {
          setVerified({ found, chainId: source.chainId });
          setOutcome('verified');
        } else if (answers.some((answer) => answer.kind === 'unreadable')) {
          setOutcome('not-checked');
        } else {
          setOutcome('missing');
        }
      })
      .catch(() => {
        setOutcome('not-checked');
      });
  }, [account, candidates, native]);

  useEffect(run, [run]);

  const guardian = verified?.found.guardian ?? null;
  const standing = guardian === null ? null : guardianStanding(guardian, { paired, confirmed });

  // The signer pins the vault itself: it checks the reads with the core and, unless this phone is paired with the
  // guardian already, asks the user in its own window. The tap on this screen does not vouch for anything.
  const pin = useCallback(async (): Promise<boolean> => {
    if (verified === null || account.signer.kind !== 'derived') return false;
    const { found, chainId } = verified;
    const result = await wallet.vault.pairRecover(
      String(chainId),
      account.signer.index,
      {
        safe: found.safe,
        delay: found.delay,
        canceller: found.canceller,
        guardian: found.guardian,
        cooldownSecs: found.cooldownSecs,
      },
      [...found.evidence],
    );
    if (result.status !== 'pinned') return false;
    setPinned(found.safe);
    return true;
  }, [account, verified, wallet]);

  useEffect(() => {
    if (standing === 'paired' && pinned === null) void pin();
  }, [pin, pinned, standing]);

  // A recovered vault is only kept, and so only watched, once the signer pinned it.
  useEffect(() => {
    if (verified === null || standing === null || standing === 'unconfirmed') return;
    const { found, chainId } = verified;
    if (pinned?.toLowerCase() !== found.safe.toLowerCase()) return;
    wallet.persona.set((data) => {
      const known = data.vaults.some(
        (record) =>
          record.config.chainId === chainId &&
          record.config.safe.toLowerCase() === found.safe.toLowerCase(),
      );
      if (known) return data;
      return saveVault(data, {
        config: {
          chainId,
          safe: found.safe,
          delay: found.delay,
          canceller: found.canceller,
          owner: account.address,
          guardian: found.guardian,
          cooldownSecs: found.cooldownSecs,
          expirationSecs: recoveredExpirationSecs,
        },
        guardianLabel: paired?.label ?? recoveryCopy.vault.guardianName,
        // The creation block is not known; a queue read that starts at zero cannot miss an item.
        createdBlock: 0n,
        createdAtMs: wallet.nowMs(),
        watchedAtMs: null,
        queuedHere: [],
        tested: false,
      });
    });
  }, [account, paired, pinned, standing, verified, wallet]);

  const result: VaultResult =
    outcome === 'verified' ? (pinned === null ? 'unconfirmed' : 'found') : outcome;
  const confirm = useCallback(() => {
    if (guardian === null) return;
    void pin().then((done) => {
      if (done) setConfirmed((list) => [...list, guardian]);
    });
  }, [guardian, pin]);
  return { result, guardian, retry: run, confirm };
}

function VaultStep({
  result,
  guardian,
  retry,
  onConfirm,
  camera,
  onAdd,
}: {
  result: VaultResult;
  guardian: Address | null;
  retry: () => void;
  onConfirm: () => void;
  camera: CameraAccess | null;
  onAdd: (candidate: VaultCandidate) => void;
}) {
  return (
    <View style={styles.block}>
      <FocusedHeading variant="headline">{recoveryCopy.vault.title}</FocusedHeading>
      {result === 'checking' ? (
        <SkeletonGroup label={recoveryCopy.vault.checking} testID="vault-checking">
          <AppText variant="body" color="secondary">
            {recoveryCopy.vault.checking}
          </AppText>
          <Skeleton width="100%" height={theme.size['row-min']} radius="md" />
        </SkeletonGroup>
      ) : null}
      {result === 'found' ? (
        <>
          <AppText variant="body">{recoveryCopy.vault.found}</AppText>
          <AppText variant="body" color="secondary">
            {recoveryCopy.vault.foundBody}
          </AppText>
          <AppText variant="body" color="secondary">
            {recoveryCopy.vault.gasNote}
          </AppText>
        </>
      ) : null}
      {result === 'unconfirmed' && guardian !== null ? (
        <>
          <AppText variant="body" accessibilityRole="header">
            {recoveryCopy.vault.unconfirmedTitle}
          </AppText>
          <AppText variant="body" color="secondary">
            {recoveryCopy.vault.unconfirmedBody}
          </AppText>
          <AppText variant="footnote" color="secondary">
            {recoveryCopy.vault.guardianLabel}
          </AppText>
          <AddressText address={guardian} testID="recovery-guardian-address" />
          <Button
            label={recoveryCopy.vault.confirmGuardian}
            variant="secondary"
            onPress={onConfirm}
            testID="recovery-confirm-guardian"
          />
        </>
      ) : null}
      {result === 'missing' ? (
        <>
          <AppText variant="body">{recoveryCopy.vault.missingTitle}</AppText>
          <AppText variant="body" color="secondary">
            {recoveryCopy.vault.missingBody}
          </AppText>
          <VaultSources camera={camera} onAdd={onAdd} />
        </>
      ) : null}
      {result === 'not-checked' ? <NotChecked retry={retry} /> : null}
    </View>
  );
}

function NotChecked({ retry }: { retry: () => void }) {
  return (
    <>
      <AppText variant="body">{recoveryCopy.notChecked}</AppText>
      <AppText variant="body" color="secondary">
        {recoveryCopy.notCheckedBody}
      </AppText>
      <Button
        label={recoveryCopy.retry}
        variant="secondary"
        size="md"
        width="auto"
        onPress={retry}
      />
    </>
  );
}

function ApprovalsStep({ account, onOpen }: { account: WalletAccount; onOpen: () => void }) {
  const { state, controller } = useApprovals(account);
  const rows = state.chains.flatMap((chain) => chain.rows);
  const flagged = flaggedRows(rows).length;
  const unchecked = state.chains.some(
    (chain) => chain.status === 'offline' || chain.status === 'unavailable',
  );
  return (
    <View style={styles.block}>
      <FocusedHeading variant="headline">{recoveryCopy.approvals.title}</FocusedHeading>
      {unchecked && flagged === 0 ? (
        <NotChecked
          retry={() => {
            void controller.load();
          }}
        />
      ) : (
        <>
          <AppText variant="body">
            {flagged === 0 ? recoveryCopy.approvals.clear : recoveryCopy.approvals.some(flagged)}
          </AppText>
          {flagged === 0 ? null : (
            <Button label={recoveryCopy.approvals.open} variant="secondary" onPress={onOpen} />
          )}
        </>
      )}
    </View>
  );
}

function QueueStep({ hasVault, onGuardian }: { hasVault: boolean; onGuardian: () => void }) {
  return (
    <View style={styles.block}>
      <FocusedHeading variant="headline">{recoveryCopy.queue.title}</FocusedHeading>
      {hasVault ? (
        <>
          <AppText variant="body">{recoveryCopy.queue.wasntQueuedHere}</AppText>
          <AppText variant="body" color="secondary">
            {recoveryCopy.queue.question}
          </AppText>
          <Button label={recoveryCopy.queue.cancel} variant="secondary" onPress={onGuardian} />
        </>
      ) : (
        <>
          <AppText variant="body">{recoveryCopy.queue.empty}</AppText>
          <AppText variant="body" color="secondary">
            {recoveryCopy.queue.emptyBody}
          </AppText>
        </>
      )}
    </View>
  );
}

function ProtectionsStep() {
  const wallet = useWallet();
  // Set during this setup already, so there is nothing to offer. Both personas see the same card
  // otherwise, whether or not an old phone had a duress PIN, so it tells nothing about either.
  const duressSet = useStore(wallet.persona, (data) => data.duressSet);
  const [setting, setSetting] = useState(false);
  const [later, setLater] = useState(false);
  return (
    <View style={styles.block}>
      <FocusedHeading variant="headline">{recoveryCopy.protections.title}</FocusedHeading>
      <AppText variant="body" color="secondary">
        {recoveryCopy.protections.alertsBody}
      </AppText>
      {!duressSet && !later ? (
        <View style={styles.block}>
          <AppText variant="body">{recoveryCopy.protections.duressTitle}</AppText>
          <AppText variant="body" color="secondary">
            {recoveryCopy.protections.duressBody}
          </AppText>
          <Button
            label={recoveryCopy.protections.duressNow}
            size="md"
            width="auto"
            onPress={() => {
              setSetting(true);
            }}
          />
          <Button
            label={recoveryCopy.protections.duressLater}
            variant="secondary"
            size="md"
            width="auto"
            onPress={() => {
              setLater(true);
            }}
          />
        </View>
      ) : null}
      <AppText variant="body" color="secondary">
        {recoveryCopy.protections.advice}
      </AppText>
      <DuressSetup
        visible={setting}
        onClose={() => {
          setSetting(false);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: theme.space['4'], gap: theme.space['4'] },
  block: { gap: theme.space['2'] },
  actions: { gap: theme.space['2'] },
});
