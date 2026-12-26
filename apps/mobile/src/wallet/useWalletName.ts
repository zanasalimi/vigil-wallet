import { useEffect, useState } from 'react';

import type { CheckWalletNameResult, NameFailure, WalletId } from '../../modules/signer';
import { signerWalletOps } from './addWallet';

/** The field asks after a pause, so counting characters stays the core's job and typing is never held up. */
export const nameCheckDelayMs = 250;

export type WalletNameState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'ok'; name: string }
  | { status: 'refused'; failure: NameFailure }
  | { status: 'unavailable'; failure: 'unreadable' | 'locked' | 'failed' };

type Check = (name: string, renaming: WalletId | null) => Promise<CheckWalletNameResult>;

function stateOf(result: CheckWalletNameResult): WalletNameState {
  if (result.status === 'ok') return { status: 'ok', name: result.name };
  if (result.status === 'unreadable' || result.status === 'locked' || result.status === 'failed') {
    return { status: 'unavailable', failure: result.status };
  }
  return { status: 'refused', failure: result.status };
}

/** What the signer says about the typed name. An answer for text that has since changed is dropped. */
export function useWalletName(
  text: string,
  renaming: WalletId | null,
  check: Check = signerWalletOps.checkName,
): WalletNameState {
  const [state, setState] = useState<WalletNameState>(
    text === '' ? { status: 'idle' } : { status: 'checking' },
  );
  useEffect(() => {
    if (text === '') {
      setState({ status: 'idle' });
      return;
    }
    setState({ status: 'checking' });
    let live = true;
    const timer = setTimeout(() => {
      check(text, renaming)
        .then((result) => {
          if (live) setState(stateOf(result));
        })
        .catch(() => {
          if (live) setState({ status: 'unavailable', failure: 'failed' });
        });
    }, nameCheckDelayMs);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [text, renaming, check]);
  return state;
}
