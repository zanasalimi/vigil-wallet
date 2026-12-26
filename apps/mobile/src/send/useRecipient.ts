import { useEffect, useRef, useState } from 'react';
import type { Address, Hex } from 'viem';

import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';

import { parseRecipient } from '../address/address';
import { readCode, type Reading } from '../rpc/crossCheck';
import { useStore } from '../store/store';
import { listedTokensFor } from '../tokens/lists';
import { useActiveChain, useSettings, useWallet } from '../wallet/context';
import {
  analyzeRecipient,
  canStillBecomeAddress,
  type OwnWallet,
  type RecipientAnalysis,
} from './recipient';
import { resolveName, type NameResult } from './ens';

export type RecipientState =
  | { kind: 'empty' }
  | { kind: 'typo' }
  | { kind: 'invalid' }
  | { kind: 'looking-up' }
  | { kind: 'name-problem'; problem: Exclude<NameResult, { kind: 'resolved' }> }
  | ({
      kind: 'ready';
      address: Address;
      name: string | null;
      chainRecordMissing: boolean;
      /** The recipient has no contract code, so a native send needs only the fixed gas. */
      plain: boolean;
    } & RecipientAnalysis);

/**
 * Pauses before the second and third try of the code check. One dropped request on a weak
 * connection should not turn Continue off, but the wait stays short: the sources already
 * give up after 5 seconds each, and a third failure is shown as it is.
 */
export const codeRetryPausesMs = [600, 1800] as const;

/**
 * Hard upper bound for the whole code check, retries included. Without it a source that
 * never answers leaves the check running with nothing to show; at the cap the check ends
 * as "unavailable", which keeps Continue off and brings Try again back.
 */
export const codeCheckCapMs = 20_000;

/**
 * Two-source code read that tries again when a source did not answer. Sources that answered
 * but disagree are never asked again: asking until they agree would hide the disagreement.
 */
async function readRecipientCode(
  access: ChainAccess,
  chain: SupportedChain,
  address: Address,
  ticket: { live: boolean },
): Promise<Reading<Hex>> {
  const budget = { over: false };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const capped = new Promise<Reading<Hex>>((resolve) => {
    timer = setTimeout(() => {
      budget.over = true;
      resolve({ kind: 'unavailable' });
    }, codeCheckCapMs);
  });
  try {
    return await Promise.race([readWithRetries(access, chain, address, ticket, budget), capped]);
  } finally {
    clearTimeout(timer);
  }
}

async function readWithRetries(
  access: ChainAccess,
  chain: SupportedChain,
  address: Address,
  ticket: { live: boolean },
  budget: { over: boolean },
): Promise<Reading<Hex>> {
  for (let attempt = 0; ; attempt += 1) {
    // The pair is chosen again each time, since a source that failed may have been swapped out.
    const pair = access.signingPair(chain);
    const code = pair === null ? ({ kind: 'unavailable' } as const) : await readCode(pair, address);
    const pause = codeRetryPausesMs[attempt];
    if (code.kind !== 'unavailable' || pause === undefined || !ticket.live || budget.over)
      return code;
    await new Promise<void>((resolve) => setTimeout(resolve, pause));
  }
}

/** Turns what the user typed into a checked recipient: format, name, code and trust status. */
export function useRecipient(
  text: string,
  ownWallets: readonly OwnWallet[],
  selectedToken?: string | null,
  /** The network the send is on, when it is not the wallet's active one. */
  onChain?: SupportedChain,
) {
  const wallet = useWallet();
  const activeChain = useActiveChain();
  const chain = onChain ?? activeChain;
  const settings = useSettings();
  const persona = useStore(wallet.persona, (value) => value);
  const [state, setState] = useState<RecipientState>({ kind: 'empty' });
  // What the settled answer was worked out for. A caller that has since switched asset or network
  // sees the mismatch in the same render, before the check restarts.
  const [settledFor, setSettledFor] = useState<{ chainId: number; token: string | null } | null>(
    null,
  );
  // Bumped to analyse the same text again once the clipboard guard learned something new.
  const [round, setRound] = useState(0);
  // A second tap while a check runs must not start a parallel one.
  const checking = useRef(false);
  // Callers pass a fresh array every render; the effect keys on its content instead.
  const ownKey = JSON.stringify(ownWallets);
  const ownRef = useRef(ownWallets);
  ownRef.current = ownWallets;

  useEffect(() => {
    const parsed = parseRecipient(text);
    if (text.trim() === '') {
      setState({ kind: 'empty' });
      return;
    }
    if (parsed.kind === 'bad-checksum') {
      setState({ kind: 'typo' });
      return;
    }
    if (parsed.kind === 'invalid') {
      // Nothing to judge yet: the person is still typing toward an address.
      setState(canStillBecomeAddress(text) ? { kind: 'empty' } : { kind: 'invalid' });
      return;
    }
    const ticket = { live: true };
    setState({ kind: 'looking-up' });
    checking.current = true;
    void (async () => {
      let address: Address;
      let name: string | null = null;
      let chainRecordMissing = false;
      if (parsed.kind === 'name') {
        const result = await resolveName(wallet.access, settings.mode, chain, parsed.name);
        if (!ticket.live) return;
        if (result.kind !== 'resolved') {
          checking.current = false;
          setState({ kind: 'name-problem', problem: result });
          return;
        }
        address = result.address;
        name = result.name;
        chainRecordMissing = result.chainRecordMissing;
      } else {
        address = parsed.address;
      }
      const code = await readRecipientCode(wallet.access, chain, address, ticket);
      if (!ticket.live) return;
      checking.current = false;
      const analysis = analyzeRecipient(address, {
        contacts: persona.contacts,
        recents: recentsOf(persona.sent),
        own: ownRef.current,
        tokenContracts: [
          ...listedTokensFor(chain.id).map((token) => token.address),
          ...(selectedToken === undefined || selectedToken === null ? [] : [selectedToken]),
        ],
        code,
        ens:
          name === null
            ? null
            : { name, previous: persona.ensLast[name] ?? null, chainRecordMissing },
        clipboardMismatch: wallet.clipboard.mismatchFor(address),
        now: wallet.nowMs(),
      });
      setSettledFor({ chainId: chain.id, token: selectedToken?.toLowerCase() ?? null });
      setState({
        kind: 'ready',
        address,
        name,
        chainRecordMissing,
        plain: code.kind !== 'unavailable' && code.value === '0x',
        ...analysis,
      });
    })();
    return () => {
      ticket.live = false;
      checking.current = false;
    };
  }, [
    text,
    chain,
    settings.mode,
    wallet,
    persona.contacts,
    persona.sent,
    persona.ensLast,
    ownKey,
    selectedToken,
    round,
  ]);

  const current =
    settledFor !== null &&
    settledFor.chainId === chain.id &&
    settledFor.token === (selectedToken?.toLowerCase() ?? null);
  return {
    state,
    /** The answer in `state` belongs to the asset and network passed in now. */
    current,
    recheck: () => {
      if (checking.current) return;
      setRound((value) => value + 1);
    },
  };
}

/** One entry per address this persona sent to, with when it last did and how often. */
export function recentsOf(sent: readonly { to: string; sentAtMs: number }[]) {
  const byAddress = new Map<string, { address: string; lastUsedAt: number; count: number }>();
  for (const record of sent) {
    const key = record.to.toLowerCase();
    const existing = byAddress.get(key);
    byAddress.set(key, {
      address: record.to,
      lastUsedAt: Math.max(existing?.lastUsedAt ?? 0, record.sentAtMs),
      count: (existing?.count ?? 0) + 1,
    });
  }
  return [...byAddress.values()];
}
