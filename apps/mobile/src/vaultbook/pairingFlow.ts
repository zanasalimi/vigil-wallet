import { getAddress } from 'viem';

import type { BookPairing, PairFramesResult } from '../../modules/signer';
import { createCollector } from '../pairing/collector';
import { deviceLabel, sanitizeLabel } from '../pairing/label';
import { saveVault } from '../store/persona';
import { createStore } from '../store/store';
import { receiptPollMs } from '../vaults/chainRead';
import { checkSetup, startSetup } from '../vaults/setup';
import type { CooldownHours } from '../vaults/types';
import { usedOnChain, vaultChain, vaultPair } from './chain';
import { heldVault, ownerSigner, pickOwnerAccount } from './held';
import { sleeper, type AdapterDeps } from './deps';
import { failReasonOf, operationFailure, signingFailure } from './failures';
import { displayPeerName } from './names';
import { vaultChainId } from './network';
import { createReplacement, resumeReplacement } from './replacement';
import { normalId } from './signerBook';
import type {
  PairingFlow,
  PairingFrame,
  PairingInput,
  PairingState,
  ScannedFrame,
  ShownFrame,
} from './service';
import type { FailReason } from './types';

/** How long an invite stays good: the signer ends a pairing session after the same five minutes. */
const inviteSeconds = 300;
const expirationSecs = 604_800;
const secondsPerHour = 3600;
const confirmAttempts = 60;

/** One `PairingState` or a stop, whatever the step ends in. */
type Stop = Extract<PairingState, { step: 'stopped' }>['reason'];

export interface FlowHooks {
  /** Something in the book or on chain changed; open screens read again. */
  changed: () => void;
}

/**
 * Drives one pairing for either phone. The phones trade four frames, the six digits are compared
 * in a window only the signer draws, and the owner's phone then makes the vault. Every
 * decision about who signed what is the signer's; this orders the steps and says what went wrong.
 */
export function createPairingFlow(
  deps: AdapterDeps,
  input: PairingInput,
  hooks: FlowHooks,
): PairingFlow {
  const store = createStore<PairingState>({ step: 'preparing' });
  const collector = createCollector();
  const sleep = sleeper(deps);
  const guardianSide = input.kind === 'guardian';
  let pairingId: string | null = null;
  let salt: `0x${string}` | null = null;
  const expiresAt = Math.floor(deps.nowMs() / 1000) + inviteSeconds;
  let busy = false;
  let ended = false;
  let replacement: ReturnType<typeof createReplacement> | null = null;

  const set = (next: PairingState): void => {
    if (!ended) store.set(next);
  };
  const stop = (reason: Stop): void => {
    set({ step: 'stopped', reason });
    ended = true;
  };
  const stopOn = (result: {
    status: 'failed';
    reason: Parameters<typeof failReasonOf>[0];
  }): void => {
    stop(failReasonOf(result.reason));
  };

  const label = (): string => sanitizeLabel(deps.label?.() ?? deviceLabel());

  async function show(frame: ShownFrame): Promise<void> {
    const frames: PairFramesResult = await deps.vault.pairFrames();
    if (frames.status === 'failed') {
      stopOn(frames);
      return;
    }
    set({ step: 'show', frame, parts: frames.parts, expiresAt });
  }

  function scan(frame: ScannedFrame): void {
    collector.reset();
    set({
      step: 'scan',
      frame,
      have: 0,
      frames: 0,
      // The old guardian's answer has its own window, which the replacement checks.
      ...(frame === 'answer' ? {} : { expiresAt }),
    });
  }

  async function begin(): Promise<void> {
    if (input.kind === 'replace') {
      const held = await heldVault(deps, input.vaultId, 'owner');
      if (held === null) {
        stop('not-paired');
        return;
      }
      // A replacement that already ran is finished from the chain, never paired or requested again.
      const resumed = await resumeReplacement(deps, input.vaultId, { changed: hooks.changed });
      if (resumed.kind === 'done') {
        set({
          step: 'done',
          peerName: displayPeerName(resumed.guardianLabel, true),
          vaultId: resumed.vaultId,
        });
        ended = true;
        return;
      }
      if (resumed.kind === 'failed') {
        stop(resumed.reason);
        return;
      }
      // The signer pairs the new guardian for this vault's own account and terms, so only the name is the app's.
      const started = await deps.vault.pairBeginReplacement(
        String(vaultChainId),
        held.config.safe,
        sanitizeLabel(input.ownerName),
      );
      if (started.status === 'failed') {
        stopOn(started);
        return;
      }
      await show('invite');
      return;
    }
    if (input.kind === 'owner') {
      const account = await pickOwnerAccount(deps, input.owner);
      if (account === null) {
        stop('owned-full');
        return;
      }
      const started = await deps.vault.pairBeginMain(
        sanitizeLabel(input.ownerName),
        account.walletId,
        {
          chainId: String(vaultChainId),
          cooldownSecs: input.hours * secondsPerHour,
          expirationSecs,
        },
        input.vaultName,
      );
      if (started.status === 'failed') {
        stopOn(started);
        return;
      }
      await show('invite');
      return;
    }
    const addresses = await deps.vault.guardianKeyAddresses();
    const begin = async () => {
      const { book } = await deps.book.refresh();
      const taken = new Set(
        book.pairings.flatMap(({ key }) =>
          key.kind === 'guardian' && key.index !== null ? [key.index] : [],
        ),
      );
      const used = await usedOnChain(() => vaultPair(deps.access), addresses, taken);
      return used === null ? null : deps.vault.pairBeginGuardian(label(), used);
    };
    let started = await begin();
    // The free key can be taken between the read and the start; one fresh read settles it.
    if (started?.status === 'failed' && started.reason === 'keys_exhausted') {
      started = await begin();
    }
    if (started === null) {
      stop('offline');
      return;
    }
    if (started.status === 'cancelled') {
      stop('words-cancelled');
      return;
    }
    if (started.status === 'failed') {
      stopOn(started);
      return;
    }
    scan('invite');
  }

  async function peerNameOf(id: string): Promise<string> {
    const { book } = await deps.book.refresh();
    const pairing: BookPairing | undefined = book.pairings.find(
      (entry) => normalId(entry.id) === normalId(id),
    );
    return displayPeerName(pairing?.peerLabel ?? '', pairing?.role === 'owner');
  }

  async function compare(): Promise<void> {
    set({ step: 'compare' });
    const result = await deps.vault.pairCompare();
    if (result.status === 'discarded') {
      stop('mismatch');
      return;
    }
    if (result.status === 'failed') {
      stopOn(result);
      return;
    }
    pairingId = result.pairingId;
    if (guardianSide) {
      scan('plan');
      return;
    }
    if (input.kind === 'replace') {
      await requestApproval(result.pairingId);
      return;
    }
    salt = deps.randomSalt();
    const plan = await deps.vault.pairPlan(result.pairingId, salt);
    if (plan.status === 'failed') {
      stopOn(plan);
      return;
    }
    set({ step: 'show', frame: 'plan', parts: plan.parts, expiresAt });
  }

  /** The new guardian is paired; the request the old guardian has to approve is signed and shown. */
  async function requestApproval(successorId: string): Promise<void> {
    if (input.kind !== 'replace') return;
    set({ step: 'replacing' });
    replacement = createReplacement(
      deps,
      { vaultId: input.vaultId, successorId },
      { changed: hooks.changed },
    );
    const prepared = await replacement.prepare();
    if (!prepared.ok) {
      stop(prepared.reason);
      return;
    }
    set({
      step: 'show',
      frame: 'release',
      parts: prepared.value.parts,
      expiresAt: prepared.value.expiresAt,
    });
  }

  async function answered(parts: string[]): Promise<void> {
    if (replacement === null) return;
    set({ step: 'replacing' });
    const finished = await replacement.finish(parts);
    if (finished.kind === 'again') {
      collector.reset();
      set({ step: 'scan', frame: 'answer', have: 0, frames: 0, problem: finished.reason });
      return;
    }
    if (finished.kind === 'failed') {
      stop(finished.reason);
      return;
    }
    set({
      step: 'done',
      peerName: displayPeerName(finished.guardianLabel, true),
      vaultId: finished.vaultId,
    });
    ended = true;
  }

  async function received(parts: string[], frame: PairingFrame): Promise<void> {
    if (frame === 'answer') {
      await answered(parts);
      return;
    }
    if (frame === 'plan') {
      if (pairingId === null) return;
      const joined = await deps.vault.pairJoin(pairingId, parts);
      if (joined.status === 'failed') {
        stopOn(joined);
        return;
      }
      const peerName = await peerNameOf(pairingId);
      await deps.book.refresh();
      hooks.changed();
      set({ step: 'done', peerName });
      ended = true;
      return;
    }
    const accepted = await deps.vault.pairAccept(parts);
    if (accepted.status === 'failed') {
      stopOn(accepted);
      return;
    }
    if (frame === 'reply') await show('reveal');
    else if (frame === 'invite') await show('reply');
    else await compare();
  }

  async function guard(work: () => Promise<void>): Promise<void> {
    if (busy || ended) return;
    busy = true;
    try {
      await work();
    } catch {
      stop('unknown');
    } finally {
      busy = false;
    }
  }

  async function create(): Promise<void> {
    const book = (await deps.book.refresh()).book;
    const pairing = book.pairings.find(
      (entry) => pairingId !== null && normalId(entry.id) === normalId(pairingId),
    );
    const hours = pairing === undefined ? 0 : pairing.cooldownSecs / secondsPerHour;
    if (
      pairing === undefined ||
      salt === null ||
      pairing.key.kind !== 'account' ||
      (hours !== 24 && hours !== 48)
    ) {
      stop('unknown');
      return;
    }
    const owner = ownerSigner(pairing);
    if (owner === null) {
      stop('unknown');
      return;
    }
    const chain = vaultChain();
    const setupDeps = {
      access: deps.access,
      vaultCore: deps.vaultCore,
      signer: deps.vaultSigner,
      randomSalt: deps.randomSalt,
    };
    const started = await startSetup(setupDeps, {
      chain,
      owner: getAddress(pairing.own),
      walletId: owner,
      guardian: getAddress(pairing.peer),
      cooldownHours: hours satisfies CooldownHours,
      salt,
    });
    if (started.kind !== 'sent') {
      stop(setupFailure(started));
      if (started.kind === 'refused') await deps.vault.pairAbandon();
      return;
    }
    for (let attempt = 0; attempt < confirmAttempts; attempt += 1) {
      const look = await checkSetup(setupDeps, started.config, started.hash);
      if (look.kind === 'reverted') {
        await deps.vault.pairAbandon();
        stop('unknown');
        return;
      }
      if (look.kind === 'verified') {
        if (look.check.kind === 'mismatch') {
          await deps.vault.pairAbandon();
          stop('mismatch');
          return;
        }
        if (look.check.kind === 'protected') {
          const pinned = await deps.vault.pairVerified(String(vaultChainId), started.config.safe, [
            ...look.check.evidence,
          ]);
          if (pinned.status === 'failed') {
            stopOn(pinned);
            return;
          }
          deps.persona.set((persona) =>
            saveVault(persona, {
              config: started.config,
              guardianLabel: pairing.peerLabel,
              createdBlock: look.createdBlock,
              createdAtMs: deps.nowMs(),
              watchedAtMs: null,
              queuedHere: [],
              tested: false,
            }),
          );
          void deps.backend.vaultWatch({
            chainId: started.config.chainId,
            safe: started.config.safe,
            delay: started.config.delay,
          });
          await deps.book.refresh();
          hooks.changed();
          set({
            step: 'done',
            peerName: displayPeerName(pairing.peerLabel, pairing.role === 'owner'),
          });
          ended = true;
          return;
        }
      }
      await sleep(receiptPollMs);
    }
    // Sent but not seen in time: the vault stays pinned as unchecked and the Vault tab keeps looking.
    hooks.changed();
    stop('timeout');
  }

  void guard(begin);

  return {
    state: store.get,
    subscribe: store.subscribe,
    feed(text) {
      const current = store.get();
      // A camera keeps reading after the frame is complete; that repeat is not a bad code.
      if (current.step !== 'scan' || busy) return 'taken';
      // The old guardian's answer has its own, shorter window, which the replacement checks.
      if (current.frame !== 'answer' && Math.floor(deps.nowMs() / 1000) > expiresAt) {
        stop('expired');
        return 'expired';
      }
      const result = collector.add(text);
      if (result.kind === 'ignored') return 'invalid';
      if (result.kind === 'partial') {
        set({ ...current, have: result.have, frames: result.total });
        return 'taken';
      }
      void guard(() => received(result.parts, current.frame));
      return 'taken';
    },
    next() {
      const current = store.get();
      if (current.step !== 'show') return;
      void guard(async () => {
        if (current.frame === 'invite') scan('reply');
        else if (current.frame === 'release') scan('answer');
        else if (current.frame === 'reply') scan('reveal');
        else if (current.frame === 'reveal') await compare();
        else set({ step: 'confirm', busy: false });
      });
    },
    confirm() {
      if (store.get().step !== 'confirm') return;
      void guard(async () => {
        set({ step: 'confirm', busy: true });
        await create();
      });
    },
    cancel() {
      const current = store.get();
      // A vault that is being created is never dropped by leaving the screen.
      if (ended || (current.step === 'confirm' && current.busy)) return;
      ended = true;
      void deps.vault.pairCancel();
    },
  };
}

function setupFailure(
  result: Exclude<Awaited<ReturnType<typeof startSetup>>, { kind: 'sent' }>,
): FailReason {
  switch (result.kind) {
    case 'unreachable':
      return 'offline';
    case 'sources-disagree':
      return 'sources-disagree';
    case 'short-of-funds':
      return 'short-of-fee';
    case 'refused':
    case 'unavailable':
      return 'unknown';
    case 'broadcast-failed':
      return operationFailure(result);
    case 'cancelled':
    case 'blocked':
    case 'locked':
      return signingFailure(result);
  }
}
