import { isAddress, isAddressEqual, isHex, type Hex } from 'viem';

import type { IntentInput } from '../../modules/signer';
import type { VerdictInput, VerdictResult } from '../api/simulate';
import { chainById } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { broadcastTransaction } from '../send/broadcast';
import { prepareCall } from '../send/prepare';
import type { Call } from '../send/transaction';
import { unlimitedApprove } from './approveCall';
import { implementationChanged, type ProxyImplementation } from './implementation';
import type { IntentAsset } from './intent';
import type { NativeSigning } from './native';
import type { SigningPrompts } from './prompts';
import type { ClientCaution, SignerRef, SigningAsset, SigningVerdict } from './signer';
import type {
  DappRequester,
  SendTransactionInput,
  SignPersonalMessageInput,
  SignTypedDataInput,
  SigningOutcome,
  SigningService,
} from './types';

export interface SigningServiceDeps {
  signing: NativeSigning;
  access: ChainAccess;
  /** Tokens the app knows on a chain: the core checks what typed data is addressed to against them. */
  knownAssets?: (chainId: number) => readonly SigningAsset[];
  /** What the intent card offers for an asset, native coin first. */
  intentAssets?: (chainId: number) => readonly IntentAsset[];
  /** Questions for the user before the native sheet. Without it a request goes straight there. */
  prompts?: SigningPrompts;
  /** The core's `limit_approval`: new unsigned bytes for an exact amount, or null if refused. */
  limitApproval?: (unsignedTransaction: Hex, amount: bigint) => Hex | null;
  /** The backend simulation, whose verdict the core counts and whose proxies are read again. */
  verdict?: (query: VerdictInput) => Promise<VerdictResult>;
  /** The user's balance of a token, to cap the exact amount offered. Null when unknown. */
  balanceOf?: (chainId: number, token: string, holder: string) => Promise<bigint | null>;
}

const refused: SigningOutcome = { status: 'refused' };
const rejected: SigningOutcome = { status: 'rejected' };
const maxTypedDataBytes = 65_536;
const intentMismatch = 'intent_mismatch';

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

function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * The WalletConnect side of signing. A request that cannot be built from what the dapp sent
 * never reaches the sheet; one that does is decoded and shown by the native sheet from the
 * exact bytes, whatever the dapp claimed it meant.
 */
export function createSigningService(deps: SigningServiceDeps): SigningService {
  const { signing, access, prompts } = deps;
  const assetsOn = (chainId: number): readonly SigningAsset[] => deps.knownAssets?.(chainId) ?? [];

  async function signerFor(account: string): Promise<SignerRef | null> {
    if (!isAddress(account, { strict: false })) return null;
    const held = await signing.accounts();
    return held.find((entry) => isAddressEqual(entry.address, account))?.signer ?? null;
  }

  /** Asks what the user means to do. `undefined` means no card is wired; null means closed. */
  async function askIntent(
    requester: DappRequester,
    subject: 'transaction' | 'typed_data',
    chainId: number,
    previous: IntentInput | null,
  ): Promise<IntentInput | null | undefined> {
    if (prompts === undefined) return undefined;
    return prompts.askIntent({
      requester,
      subject,
      chainId,
      assets: deps.intentAssets?.(chainId) ?? [],
      previous,
    });
  }

  /** Sends nothing if a proxy the simulation saw now points somewhere else. */
  async function upgraded(
    chainId: number,
    implementations: readonly ProxyImplementation[],
  ): Promise<boolean> {
    if (implementations.length === 0) return false;
    let chain;
    try {
      chain = chainById(chainId);
    } catch {
      return true;
    }
    return implementationChanged(access, chain, implementations);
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

      let intent = await askIntent(input.requester, 'transaction', chain.id, null);
      if (intent === null) return rejected;

      const prepared = await prepareCall(access, {
        chain,
        from: input.account as `0x${string}`,
        call,
        nativeToPlainAddress: false,
        assets: assetsOn(chain.id),
        cautions: [],
      });
      if (!prepared.ok) return refused;

      let unsigned = prepared.prepared.request.unsignedTransaction;
      const unlimited = unlimitedApprove(call);
      if (unlimited !== null && prompts !== undefined && deps.limitApproval !== undefined) {
        const known = assetsOn(chain.id).find((asset) =>
          isAddressEqual(asset.token, unlimited.token),
        );
        const choice = await prompts.limitApproval({
          requester: input.requester,
          chainId: chain.id,
          token: unlimited.token,
          spender: unlimited.spender,
          symbol: known?.symbol ?? 'this token',
          decimals: known?.decimals ?? null,
          stated:
            intent?.kind === 'approve' && intent.amount !== null ? BigInt(intent.amount) : null,
          balance: (await deps.balanceOf?.(chain.id, unlimited.token, input.account)) ?? null,
        });
        if (choice === null) return rejected;
        if (choice.kind === 'exact') {
          const limited = deps.limitApproval(unsigned, choice.amount);
          if (limited === null) return refused;
          unsigned = limited;
        }
      }

      const cautions = new Set<ClientCaution>(prepared.prepared.request.cautions);
      let verdicts: readonly SigningVerdict[] = [];
      let implementations: readonly ProxyImplementation[] = [];
      if (deps.verdict !== undefined) {
        const result = await deps.verdict({
          chainId: chain.id,
          from: input.account,
          unsignedTransaction: unsigned,
          headBlock: prepared.prepared.headBlock ?? null,
        });
        if (result.ok) {
          verdicts = [result.verdict];
          implementations = result.implementations;
        }
      }
      if (await upgraded(chain.id, implementations)) cautions.add('implementation_changed');

      let outcome;
      for (;;) {
        outcome = await signing.requestSignature({
          ...prepared.prepared.request,
          unsignedTransaction: unsigned,
          cautions: [...cautions],
          requester: input.requester,
          signer,
          ...(intent === undefined ? {} : { intent }),
          verdicts,
        });
        const mismatch = outcome.kind === 'blocked' && outcome.reasons.includes(intentMismatch);
        if (!mismatch || prompts === undefined || intent === undefined) break;
        const next = await prompts.mismatch({ requester: input.requester, intent });
        if (next === 'close') return rejected;
        const changed = await askIntent(input.requester, 'transaction', chain.id, intent);
        if (changed === null || changed === undefined) return rejected;
        intent = changed;
        cautions.add('intent_changed');
      }
      if (outcome.kind === 'cancelled') return rejected;
      if (outcome.kind !== 'signed') return refused;

      if (await upgraded(chain.id, implementations)) {
        await prompts?.implementationChanged();
        return refused;
      }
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

    async signTypedData(input: SignTypedDataInput): Promise<SigningOutcome> {
      if (utf8Length(input.json) > maxTypedDataBytes) return refused;
      const signer = await signerFor(input.account);
      if (signer === null) return refused;

      let intent = await askIntent(input.requester, 'typed_data', input.chainId, null);
      if (intent === null) return rejected;
      const cautions = new Set<ClientCaution>();

      let outcome;
      for (;;) {
        outcome = await signing.signTypedData({
          signer,
          chainId: input.chainId,
          json: input.json,
          requester: input.requester,
          assets: assetsOn(input.chainId),
          cautions: [...cautions],
          ...(intent === undefined ? {} : { intent }),
        });
        const mismatch = outcome.kind === 'blocked' && outcome.reasons.includes(intentMismatch);
        if (!mismatch || prompts === undefined || intent === undefined) break;
        const next = await prompts.mismatch({ requester: input.requester, intent });
        if (next === 'close') return rejected;
        const changed = await askIntent(input.requester, 'typed_data', input.chainId, intent);
        if (changed === null || changed === undefined) return rejected;
        intent = changed;
        cautions.add('intent_changed');
      }
      if (outcome.kind === 'cancelled') return rejected;
      return outcome.kind === 'signed' ? { status: 'signed', result: outcome.signature } : refused;
    },
  };
}
