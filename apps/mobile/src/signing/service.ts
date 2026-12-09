import { isAddress, isAddressEqual, isHex, type Hex } from 'viem';

import type { IntentInput } from '../../modules/signer';
import type { RiskQuery, RiskResult } from '../api/risk';
import type { VerdictInput, VerdictResult } from '../api/simulate';
import { chainById } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { broadcastTransaction } from '../send/broadcast';
import { prepareCall } from '../send/prepare';
import type { Call } from '../send/transaction';
import { unlimitedApprove } from './approveCall';
import { readSigningHead } from './head';
import { implementationChanged, type ProxyImplementation } from './implementation';
import type { RiskSubject, SubjectRequest } from './riskSubjects';
import type { IntentAsset } from './intent';
import type { NativeSigning } from './native';
import type { SigningPrompts } from './prompts';
import type { ClientCaution, SignerRef, SigningAsset, SigningVerdict } from './signer';
import { readTokenDecimals } from './tokenDecimals';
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
  /** What the backend knows about one address; the core counts the signed answer. */
  risk?: (query: RiskQuery) => Promise<RiskResult>;
  /** Whom to ask `risk` about, read by the core from the exact bytes to sign. Null if unreadable. */
  riskSubjects?: (request: SubjectRequest) => RiskSubject[] | null;
  /** The user's balance of a token, to cap the exact amount offered. Null when unknown. */
  balanceOf?: (chainId: number, token: string, holder: string) => Promise<bigint | null>;
}

const refused: SigningOutcome = { status: 'refused' };
const rejected: SigningOutcome = { status: 'rejected' };
const maxTypedDataBytes = 65_536;
const intentMismatch = 'intent_mismatch';
const delegatedPrefix = '0xef0100';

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

  /** The newest block the app's own readers see, to bound how old an answer may be. */
  async function headOf(chainId: number): Promise<bigint | null> {
    try {
      return (await access.display(chainById(chainId), 1)[0]?.head())?.number ?? null;
    } catch {
      return null;
    }
  }

  /**
   * True when every reader sees no contract at the address: empty code or a 7702 delegation.
   * A failed read or two answers that disagree about having code say nothing, because this
   * only ever adds a caution and the core already treats a missing one as unknown.
   */
  async function hasNoContract(chainId: number, address: string): Promise<boolean> {
    try {
      const pair = access.signingPair(chainById(chainId));
      if (pair === null || !isAddress(address, { strict: false })) return false;
      const reads = await Promise.allSettled(pair.map((reader) => reader.code(address)));
      return reads.every(
        (read) =>
          read.status === 'fulfilled' &&
          (read.value === '0x' || read.value.toLowerCase().startsWith(delegatedPrefix)),
      );
    } catch {
      return false;
    }
  }

  /** Spenders and operators the core decoded from the exact bytes that have no contract code. */
  async function spendersWithoutCode(
    chainId: number,
    subjects: readonly RiskSubject[],
  ): Promise<boolean> {
    const spenders = subjects.filter((subject) => subject.role === 'spender');
    const found = await Promise.all(
      spenders.map((subject) => hasNoContract(chainId, subject.address)),
    );
    return found.includes(true);
  }

  /**
   * Signed risk answers for the addresses the request touches. A missing answer is left out
   * on purpose: the core then treats that address as unknown, which only makes signing harder.
   */
  async function riskVerdicts(
    chainId: number,
    subjects: readonly RiskSubject[],
    headBlock: bigint | null,
  ): Promise<SigningVerdict[]> {
    if (deps.risk === undefined || subjects.length === 0) return [];
    const { risk } = deps;
    const head = headBlock ?? (await headOf(chainId));
    const answers = await Promise.all(
      subjects.map((subject) => risk({ chainId, ...subject, headBlock: head })),
    );
    return answers.flatMap((answer) => (answer.ok ? [answer.verdict] : []));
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
          decimals: known?.decimals ?? (await readTokenDecimals(access, chain, unlimited.token)),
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
      const spenderRequest: SubjectRequest = {
        kind: 'transaction',
        chainId: chain.id,
        from: input.account,
        unsignedTransaction: unsigned,
      };
      const subjects = deps.riskSubjects?.(spenderRequest) ?? [];
      if (await spendersWithoutCode(chain.id, subjects)) cautions.add('spender_is_eoa');
      verdicts = [
        ...verdicts,
        ...(await riskVerdicts(chain.id, subjects, prepared.prepared.headBlock ?? null)),
      ];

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
        head: await readSigningHead(access, input.chainId),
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
      const subject: SubjectRequest = {
        kind: 'typed_data',
        chainId: input.chainId,
        from: input.account,
        json: input.json,
      };
      // Same two-reader check as an on-chain approve: a permit hands the spender the same right.
      const subjects = deps.riskSubjects?.(subject) ?? [];
      if (await spendersWithoutCode(input.chainId, subjects)) cautions.add('spender_is_eoa');
      const verdicts = await riskVerdicts(input.chainId, subjects, null);
      const head = await readSigningHead(access, input.chainId);

      let outcome;
      for (;;) {
        outcome = await signing.signTypedData({
          signer,
          chainId: input.chainId,
          json: input.json,
          requester: input.requester,
          assets: assetsOn(input.chainId),
          cautions: [...cautions],
          verdicts,
          head,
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
