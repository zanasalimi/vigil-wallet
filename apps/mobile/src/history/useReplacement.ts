import { useCallback, useEffect, useState } from 'react';

import { chainById } from '../chains/chains';
import { replaceCopy } from '../copy/replace';
import { copy } from '../copy/copy';
import { executeSend } from '../send/execute';
import type { SendDraft } from '../send/prepare';
import { planReplacement, type ReplaceKind } from '../send/replace';
import { coreRiskSubjects } from '../signing/riskSubjects';
import { reasonSummary } from '../signing/reasons';
import { useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import type { HistoryEntry } from './build';
import { preparedFor, type FeeLevel, type ReadyPlan } from './replacement';

export type ReplacementView =
  | { kind: 'planning' }
  | { kind: 'ready'; plan: ReadyPlan }
  | { kind: 'already' }
  | { kind: 'unavailable' };

export interface UseReplacementInput {
  /** Null while the sheet is closed. */
  entry: HistoryEntry | null;
  kind: ReplaceKind;
  account: WalletAccount;
  offline: boolean;
  onSent: () => void;
}

export interface Replacement {
  view: ReplacementView;
  level: FeeLevel;
  setLevel: (level: FeeLevel) => void;
  sending: boolean;
  /** The last failure in plain words, or null. */
  problem: string | null;
  submit: () => void;
}

/**
 * Plans a replacement in the original's slot and hands it to the signer. The slot is checked
 * against the chain before the plan, never taken from what the app remembers.
 */
export function useReplacement({
  entry,
  kind,
  account,
  offline,
  onSent,
}: UseReplacementInput): Replacement {
  const wallet = useWallet();
  const [view, setView] = useState<ReplacementView>({ kind: 'planning' });
  const [level, setLevel] = useState<FeeLevel>('normal');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const local = entry?.local ?? null;

  useEffect(() => {
    setLevel('normal');
    setProblem(null);
    setSending(false);
    if (entry === null || local === null) return;
    if (entry.status !== 'pending') {
      setView({ kind: 'already' });
      return;
    }
    if (offline) {
      setView({ kind: 'planning' });
      return;
    }
    const run = { live: true };
    const stale = () => !run.live;
    setView({ kind: 'planning' });
    void (async () => {
      const [reader] = wallet.access.display(chainById(local.chainId), 1);
      let used = false;
      try {
        used =
          reader !== undefined &&
          (await reader.transactionCount(local.from, 'latest')) > local.nonce;
      } catch {
        // An unreadable count is not proof either way; the broadcast refuses a used slot.
      }
      if (stale()) return;
      if (used) {
        setView({ kind: 'already' });
        return;
      }
      const plan = await planReplacement(wallet.access, local, kind);
      if (stale()) return;
      setView(plan.ok ? { kind: 'ready', plan } : { kind: 'unavailable' });
    })();
    return () => {
      run.live = false;
    };
  }, [entry, kind, local, offline, wallet]);

  const submit = useCallback(() => {
    if (entry === null || local === null || view.kind !== 'ready') return;
    const prepared = preparedFor(view.plan, kind === 'cancel' ? 'normal' : level);
    const cancel = kind === 'cancel';
    const draft: SendDraft = {
      chain: chainById(local.chainId),
      from: local.from,
      recipient: cancel ? local.from : local.to,
      asset:
        local.token === null
          ? { kind: 'native' }
          : {
              kind: 'token',
              address: local.token,
              symbol: local.symbol,
              decimals: local.decimals,
              listed: true,
            },
      amount: cancel ? 0n : local.amount,
      recipientIsPlainAddress: true,
      cautions: prepared.cautions,
    };
    setSending(true);
    setProblem(null);
    void executeSend(
      {
        access: wallet.access,
        signer: wallet.signer,
        persona: wallet.persona,
        nowMs: wallet.nowMs,
        verdict: wallet.backend.verdict,
        risk: wallet.backend.risk,
        riskSubjects: coreRiskSubjects,
      },
      {
        draft,
        prepared,
        walletId: account.walletId,
        recipientName: null,
        symbol: local.symbol,
        decimals: local.decimals,
        kind: cancel ? 'cancel' : local.kind === 'revoke' ? 'revoke' : 'speed-up',
        replaces: local.hash,
      },
    ).then((result) => {
      setSending(false);
      switch (result.kind) {
        case 'sent':
          onSent();
          return;
        case 'cancelled':
          return;
        case 'unavailable':
          setProblem(copy.send.signerUnavailable);
          return;
        case 'blocked':
          setProblem(reasonSummary(result.reasons) ?? copy.send.blocked);
          return;
        case 'locked':
          setProblem(copy.send.locked);
          return;
        case 'broadcast-failed':
          if (result.reason === 'slot-used') setView({ kind: 'already' });
          else setProblem(replaceCopy.failed);
          return;
      }
    });
  }, [account.walletId, entry, kind, level, local, onSent, view, wallet]);

  return { view, level, setLevel, sending, problem, submit };
}
