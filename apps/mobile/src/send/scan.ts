import { classifyChain, type NetworkMode } from '../chains/chains';
import { parsePaymentCode } from '../address/eip681';
import { copy } from '../copy/copy';
import { formatTokenDetail } from '../money/amount';
import { findListedToken } from '../tokens/lists';

export interface SendPrefill {
  recipient?: string;
  amountText?: string;
  token?: string | null;
}

export type ScanOutcome =
  | { kind: 'send'; prefill: SendPrefill; chainId?: number; note?: string }
  | { kind: 'walletconnect'; uri: string }
  | { kind: 'error'; message: string };

/** Decides what a scanned or pasted code means. Anything it cannot place safely is an error. */
export function interpretScan(raw: string, mode: NetworkMode): ScanOutcome {
  const code = parsePaymentCode(raw);
  if (code.kind === 'rejected') return { kind: 'error', message: copy.send.scanNotUsable };
  if (code.kind === 'walletconnect') return { kind: 'walletconnect', uri: code.uri };

  let chainId: number | undefined;
  if (code.chainId !== undefined) {
    const chain = classifyChain(code.chainId, mode);
    if (chain.kind === 'unknown') return { kind: 'error', message: copy.send.unknownNetworkCode };
    if (chain.kind === 'other-mode') {
      return {
        kind: 'error',
        message: copy.send.otherModeCode(chain.chain.name, chain.chain.mode === 'mainnet'),
      };
    }
    chainId = chain.chain.id;
  }

  const prefill: SendPrefill = { recipient: code.recipient };
  if (code.token === undefined) {
    if (code.value !== undefined) {
      prefill.amountText = formatTokenDetail(code.value, 18).replace(/,/gu, '');
    }
  } else {
    // A token code that loses its token would be paid in the native coin instead.
    if (chainId === undefined) return { kind: 'error', message: copy.send.tokenCodeNoNetwork };
    const listed = findListedToken(chainId, code.token);
    if (listed === undefined) return { kind: 'error', message: copy.send.tokenCodeUnlisted };
    prefill.token = listed.address;
    if (code.value !== undefined) {
      prefill.amountText = formatTokenDetail(code.value, listed.decimals).replace(/,/gu, '');
    }
  }
  return {
    kind: 'send',
    prefill,
    ...(chainId === undefined ? {} : { chainId }),
    ...(code.ignoredFees ? { note: copy.send.feesIgnored } : {}),
  };
}
