import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Address } from 'viem';

import { sameAddress, type KnownAddress } from '../address/address';
import { chainById } from '../chains/chains';
import { activityCopy } from '../copy/activity';
import { findListedToken } from '../tokens/lists';
import { setApprovalStatus } from '../store/persona';
import { useStore } from '../store/store';
import { useEnabledChains, useWallet } from '../wallet/context';
import { buildHistory, type HistoryEntry, type LogObservation } from './build';
import { loadActivity } from './load';
import { canReplace, reconcile, type Observation } from './status';

interface ChainSlice {
  observations: LogObservation[];
  lowestBlock: bigint | null;
  complete: boolean;
  failed: boolean;
}

export type ActivityStatus = 'loading' | 'ready' | 'error';

export interface Activity {
  entries: HistoryEntry[];
  hidden: HistoryEntry[];
  status: ActivityStatus;
  failedChains: string[];
  /** True while there is an older 30 day slice to read on at least one network. */
  canLoadOlder: boolean;
  loadOlder: () => Promise<void>;
  refresh: () => Promise<void>;
  /** The latest nonce per network, for deciding when Speed up and Cancel appear. */
  latestNonces: Readonly<Record<number, number | undefined>>;
  isReplaceable: (hash: string) => boolean;
  originalConfirmedFirst: boolean;
}

export function useActivity(account: Address): Activity {
  const wallet = useWallet();
  const chains = useEnabledChains();
  const persona = useStore(wallet.persona, (value) => value);
  const [slices, setSlices] = useState<Record<number, ChainSlice | undefined>>({});
  const [loading, setLoading] = useState(true);
  const [latestNonces, setLatestNonces] = useState<Record<number, number | undefined>>({});
  const [originalFirst, setOriginalFirst] = useState(false);
  const personaRef = useRef(persona);
  personaRef.current = persona;

  // A granted approval stays pending until a receipt says whether the network took it.
  const settleApprovals = useCallback(async () => {
    const waiting = personaRef.current.approvalLog.filter(
      (event) => event.status === 'pending' && event.hash !== null,
    );
    for (const event of waiting) {
      const { hash } = event;
      if (hash === null) continue;
      const readers = wallet.access.display(chainById(event.chainId), 2);
      const answers = await Promise.allSettled(readers.map((reader) => reader.receipt(hash)));
      const receipt =
        answers.flatMap((answer) =>
          answer.status === 'fulfilled' && answer.value !== null ? [answer.value] : [],
        )[0] ?? null;
      if (receipt === null) continue;
      wallet.persona.set((data) =>
        setApprovalStatus(
          data,
          event.id,
          receipt.status === 'success' ? 'confirmed' : 'failed',
          receipt.feePaid,
        ),
      );
    }
  }, [wallet]);

  const reconcilePending = useCallback(async () => {
    await settleApprovals();
    const pending = personaRef.current.sent.filter(
      (record) => record.status === 'pending' || record.status === 'not-sent',
    );
    if (pending.length === 0) return;
    const observations: Record<string, Observation> = {};
    const nonces: Record<number, number | undefined> = {};
    for (const chain of new Set(pending.map((record) => record.chainId))) {
      const readers = wallet.access.display(chainById(chain), 2);
      const [first] = readers;
      if (first === undefined) continue;
      let latestNonce: number | null;
      try {
        latestNonce = await first.transactionCount(account, 'latest');
        nonces[chain] = latestNonce;
      } catch {
        latestNonce = null;
      }
      for (const record of pending.filter((entry) => entry.chainId === chain)) {
        const answers = await Promise.allSettled(
          readers.map((reader) => reader.receipt(record.hash)),
        );
        const receipt =
          answers.flatMap((answer) =>
            answer.status === 'fulfilled' && answer.value !== null ? [answer.value] : [],
          )[0] ?? null;
        const seen = await Promise.allSettled(
          readers.map((reader) => reader.transaction(record.hash)),
        );
        observations[record.hash] = {
          latestNonce,
          receipt,
          seen: seen.some((answer) => answer.status === 'fulfilled' && answer.value !== null),
        };
      }
    }
    setLatestNonces((previous) => ({ ...previous, ...nonces }));
    // Read from the store, not the last render: a send recorded since would be written over.
    const result = reconcile(wallet.persona.get().sent, observations, wallet.nowMs());
    if (result.originalConfirmedFirst) setOriginalFirst(true);
    wallet.persona.set((data) => ({ ...data, sent: result.records }));
  }, [account, settleApprovals, wallet]);

  const known = useMemo<KnownAddress[]>(
    () => [
      ...persona.contacts.map((entry) => ({
        address: entry.address,
        label: entry.name,
        lastUsedAt: null,
      })),
      ...persona.sent.map((entry) => ({
        address: entry.to,
        label: entry.recipientName ?? entry.to,
        lastUsedAt: entry.sentAtMs,
      })),
    ],
    [persona.contacts, persona.sent],
  );
  const knownRef = useRef(known);
  knownRef.current = known;

  const load = useCallback(
    async (older: boolean) => {
      setLoading(true);
      await Promise.all(
        chains.map(async (chain) => {
          const previous = slices[chain.id];
          if (older && previous?.complete === true && previous.lowestBlock === 0n) return;
          const result = await loadActivity({
            access: wallet.access,
            chain,
            account,
            known: knownRef.current,
            discovered: personaRef.current.discovered,
            ...(older && previous?.lowestBlock !== undefined && previous.lowestBlock !== null
              ? { resumeBelow: previous.lowestBlock }
              : {}),
          });
          if (!result.ok) {
            setSlices((current) => ({
              ...current,
              [chain.id]: {
                observations: current[chain.id]?.observations ?? [],
                lowestBlock: current[chain.id]?.lowestBlock ?? null,
                complete: false,
                failed: true,
              },
            }));
            return;
          }
          if (result.discovered.length > 0) {
            wallet.persona.set((data) => ({
              ...data,
              discovered: [...data.discovered, ...result.discovered],
            }));
          }
          setSlices((current) => ({
            ...current,
            [chain.id]: {
              observations: [
                ...(older ? (current[chain.id]?.observations ?? []) : []),
                ...result.observations,
              ],
              lowestBlock: result.lowestBlock,
              complete: result.lowestBlock === 0n,
              failed: false,
            },
          }));
        }),
      );
      await reconcilePending();
      setLoading(false);
    },
    // `slices` is read only to resume a scan, not to trigger one.
    [account, chains, reconcilePending, wallet],
  );

  useEffect(() => {
    void load(false);
  }, [account, chains.map((chain) => chain.id).join(',')]);

  const built = useMemo(() => {
    const visible: HistoryEntry[] = [];
    const hidden: HistoryEntry[] = [];
    for (const chain of chains) {
      const result = buildHistory({
        account,
        chainId: chain.id,
        sent: persona.sent,
        approvals: persona.approvalLog,
        logs: slices[chain.id]?.observations ?? [],
        known: known.filter((entry) => !sameAddress(entry.address, account)),
        tokenInfo: (_chainId, token) => {
          const listed = findListedToken(chain.id, token);
          if (listed !== undefined)
            return { symbol: listed.symbol, decimals: listed.decimals, spam: false };
          const found = persona.discovered.find(
            (entry) => entry.chainId === chain.id && sameAddress(entry.address, token),
          );
          return {
            symbol: found?.symbol ?? activityCopy.unknownToken,
            decimals: found?.decimals ?? 18,
            spam: persona.tokenChoices[`${String(chain.id)}:${token.toLowerCase()}`] !== 'shown',
          };
        },
        nowMs: wallet.nowMs(),
      });
      visible.push(...result.visible);
      hidden.push(...result.hidden);
    }
    visible.sort((a, b) => b.atMs - a.atMs);
    return { visible, hidden };
  }, [
    account,
    chains,
    known,
    persona.discovered,
    persona.sent,
    persona.approvalLog,
    persona.tokenChoices,
    slices,
    wallet,
  ]);

  const failedChains = chains
    .filter((chain) => slices[chain.id]?.failed === true)
    .map((chain) => chain.name);
  // Sends recorded on this phone are still worth showing when no network answers; the list then
  // says which networks it could not read.
  const allFailed =
    chains.length > 0 && failedChains.length === chains.length && built.visible.length === 0;
  const status: ActivityStatus =
    loading && Object.keys(slices).length < chains.length
      ? 'loading'
      : allFailed
        ? 'error'
        : 'ready';

  return {
    entries: built.visible,
    hidden: built.hidden,
    status,
    failedChains,
    canLoadOlder: chains.some(
      (chain) => slices[chain.id]?.complete === false && slices[chain.id]?.failed === false,
    ),
    loadOlder: () => load(true),
    refresh: () => load(false),
    latestNonces,
    isReplaceable: (hash) => {
      const record = persona.sent.find((entry) => entry.hash === hash);
      return (
        record !== undefined &&
        canReplace(record, latestNonces[record.chainId] ?? null, wallet.nowMs())
      );
    },
    originalConfirmedFirst: originalFirst,
  };
}
