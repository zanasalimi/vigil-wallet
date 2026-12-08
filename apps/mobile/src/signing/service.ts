import { isAddress, isAddressEqual, isHex, type Hex } from 'viem';

import { chainById } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { broadcastTransaction } from '../send/broadcast';
import { prepareCall } from '../send/prepare';
import type { Call } from '../send/transaction';
import type { NativeSigning } from './native';
import type { SignerRef } from './signer';
import type {
  SendTransactionInput,
  SignPersonalMessageInput,
  SigningOutcome,
  SigningService,
} from './types';

export interface SigningServiceDeps {
  signing: NativeSigning;
  access: ChainAccess;
}

const refused: SigningOutcome = { status: 'refused' };
const rejected: SigningOutcome = { status: 'rejected' };

function quantity(raw: unknown): bigint | null {
  if (raw === undefined) return 0n;
  if (typeof raw !== 'string' || !/^(?:0x[0-9a-fA-F]+|\d+)$/.test(raw)) return null;
  return BigInt(raw);
}

function callData(raw: unknown): Hex | null {
  if (raw === undefined) return '0x';
  if (typeof raw !== 'string' || !isHex(raw) || raw.length % 2 !== 0) return null;
  return raw.toLowerCase() as Hex;
}

/** Only what decides who gets what. Gas and fees the dapp suggested are never read. */
function callOf(transaction: Readonly<Record<string, unknown>>): Call | null {
  const { to } = transaction;
  const value = quantity(transaction['value']);
  const data = callData(transaction['data'] ?? transaction['input']);
  if (
    typeof to !== 'string' ||
    !isAddress(to, { strict: false }) ||
    value === null ||
    data === null
  ) {
    return null;
  }
  return { to, value, data };
}

/**
 * The WalletConnect side of signing. A request that cannot be built from what the dapp sent
 * never reaches the sheet; one that does is decoded and shown by the native sheet from the
 * exact bytes, whatever the dapp claimed it meant.
 */
export function createSigningService({ signing, access }: SigningServiceDeps): SigningService {
  async function signerFor(account: string): Promise<SignerRef | null> {
    if (!isAddress(account, { strict: false })) return null;
    const held = await signing.accounts();
    return held.find((entry) => isAddressEqual(entry.address, account))?.signer ?? null;
  }

  return {
    async sendTransaction(input: SendTransactionInput): Promise<SigningOutcome> {
      const call = callOf(input.transaction);
      if (call === null) return refused;
      let chain;
      try {
        chain = chainById(input.chainId);
      } catch {
        return refused;
      }
      const signer = await signerFor(input.account);
      if (signer === null) return refused;

      const prepared = await prepareCall(access, {
        chain,
        from: input.account as `0x${string}`,
        call,
        nativeToPlainAddress: false,
        assets: [],
        cautions: [],
      });
      if (!prepared.ok) return refused;

      const outcome = await signing.requestSignature({
        ...prepared.prepared.request,
        requester: input.requester,
        signer,
      });
      if (outcome.kind === 'cancelled') return rejected;
      if (outcome.kind !== 'signed') return refused;

      const sent = await broadcastTransaction(access, chain, outcome.rawTransaction);
      return sent.ok ? { status: 'signed', result: sent.hash } : refused;
    },

    async signPersonalMessage(input: SignPersonalMessageInput): Promise<SigningOutcome> {
      const signer = await signerFor(input.account);
      if (signer === null) return refused;
      const outcome = await signing.signMessage({
        signer,
        chainId: input.chainId,
        messageHex: input.messageHex,
        requester: input.requester,
      });
      if (outcome.kind === 'cancelled') return rejected;
      return outcome.kind === 'signed' ? { status: 'signed', result: outcome.signature } : refused;
    },
  };
}
