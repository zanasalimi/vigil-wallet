import { isAddress, isAddressEqual, isHex, type Address, type Hex } from 'viem';

import type { IntentInput } from '../../modules/signer';
import type { RiskQuery, RiskResult } from '../api/risk';
import type { VerdictInput, VerdictResult } from '../api/simulate';
import { readPermit2Allowance } from '../approvals/permitNonce';
import { chainById } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { broadcastTransaction } from '../send/broadcast';
import { prepareCall } from '../send/prepare';
import type { Call } from '../send/transaction';
import { approveOf } from './approveCall';
import { readSigningHead } from './head';
import { implementationChanged, type ProxyImplementation } from './implementation';
import type { RiskSubject, SubjectRequest } from './riskSubjects';
import { signedRiskVerdicts } from './riskVerdicts';
import type { IntentAsset } from './intent';
import type { DappSigning, MessageOutcome, Permit2Answer } from './native';
import type { SigningPrompts } from './prompts';
import type { ClientCaution, SignerRef, SigningAsset, SigningVerdict } from './signer';
import { readTokenDecimals } from './tokenDecimals';
import type {
  DappRequester,
  ReadRetry,
  RefusedReason,
  SendTransactionInput,
  SignPersonalMessageInput,
  SignTypedDataInput,
  SigningOutcome,
  SigningService,
} from './types';

export interface SigningServiceDeps {
  signing: DappSigning;
  access: ChainAccess;
  /** Tokens the app knows on a chain: the core checks what typed data is addressed to against them. */
  knownAssets?: (chainId: number) => readonly SigningAsset[];
  /** What the intent card offers for an asset, native coin first. */
  intentAssets?: (chainId: number) => readonly IntentAsset[];
  /** Questions for the user before the native sheet. Without it a request goes straight there. */
  prompts?: SigningPrompts;
  /**
   * The core's `limit_approval`: new unsigned bytes for an exact amount, or null if refused. The
   * decimals are the token's when known, so it draws the same line as `isBroadGrant`.
   */
  limitApproval?: (unsignedTransaction: Hex, amount: bigint, decimals: number | null) => Hex | null;
  /** The core's broad-grant line, the one the server's red verdict uses. Gates the limit card. */
  isBroadGrant?: (
    chainId: number,
    token: string,
    amount: bigint,
    decimals: number | null,
  ) => boolean;
  /** The backend simulation, whose verdict the core counts and whose proxies are read again. */
  verdict?: (query: VerdictInput) => Promise<VerdictResult>;
  /** What the backend knows about one address; the core counts the signed answer. */
  risk?: (query: RiskQuery) => Promise<RiskResult>;
  /** Whom to ask `risk` about, read by the core from the exact bytes to sign. Null if unreadable. */
  riskSubjects?: (request: SubjectRequest) => RiskSubject[] | null;
  /**
   * The core's list of Permit2 reads a permit needs before it can be signed: `allowance` calls
   * for the signing account. Empty for anything but a Permit2 allowance permit, null when the
   * core cannot read the request. Without it a Permit2 permit goes to the core with no answers,
   * and the core blocks it.
   */
  permit2Reads?: (json: string, chainId: number, owner: string) => Permit2Query[] | null;
  /** The user's balance of a token, to cap the exact amount offered. Null when unknown. */
  balanceOf?: (chainId: number, token: string, holder: string) => Promise<bigint | null>;
}

/** One read of Permit2, built by the core. */
export interface Permit2Query {
  token: Address;
  spender: Address;
  data: Hex;
}

const refused: SigningOutcome = { status: 'refused' };
const refusedFor = (reason: RefusedReason): SigningOutcome => ({ status: 'refused', reason });
const rejected: SigningOutcome = { status: 'rejected' };
const withdrawn = (signal: AbortSignal | undefined): boolean => signal?.aborted === true;
const maxTypedDataBytes = 65_536;
const intentMismatch = 'intent_mismatch';
const delegatedPrefix = '0xef0100';
/** A 7702 designator is exactly the prefix and a 20-byte address: 23 bytes. */
const delegatedLength = 2 + 23 * 2;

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

function messageResult(outcome: MessageOutcome): SigningOutcome {
  if (outcome.kind === 'signed') return { status: 'signed', result: outcome.signature };
  return outcome.kind === 'unavailable' ? refusedFor('signing_unavailable') : refused;
}

function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

const retried = Symbol('retried');

/**
 * Runs a read and, each time the person asks to try again, starts it over and drops the answer of
 * the one before. Only reads that come before the sheet go through here, so a retry can never
 * repeat a signature or a broadcast.
 */
async function rerunnable<T>(retry: ReadRetry | undefined, run: () => Promise<T>): Promise<T> {
  if (retry === undefined) return run();
  for (;;) {
    let asked: () => void = () => undefined;
    const again = new Promise<typeof retried>((resolve) => {
      asked = () => {
        resolve(retried);
      };
    });
    const stop = retry.subscribe(asked);
    try {
      const result = await Promise.race([run(), again]);
      if (result !== retried) return result;
    } finally {
      stop();
    }
  }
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
    signal: AbortSignal | undefined,
  ): Promise<IntentInput | null | undefined> {
    if (prompts === undefined) return undefined;
    // A request withdrawn while it waited must not put a card in front of a later session.
    if (withdrawn(signal)) return null;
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
   * What both readers agree the address holds: no contract (empty code or a 7702 delegation) or
   * a contract. A failed read, readers that disagree and a missing pair are all 'unconfirmed',
   * because treating a spender nobody could check as fine would fail open.
   */
  async function codeOf(
    chainId: number,
    address: string,
  ): Promise<'none' | 'contract' | 'unconfirmed'> {
    try {
      const pair = access.signingPair(chainById(chainId));
      if (pair === null || !isAddress(address, { strict: false })) return 'unconfirmed';
      const reads = await Promise.allSettled(pair.map((reader) => reader.code(address)));
      const kinds = reads.map((read) => {
        if (read.status !== 'fulfilled') return 'unconfirmed';
        const delegated =
          read.value.length === delegatedLength &&
          read.value.toLowerCase().startsWith(delegatedPrefix);
        const empty = read.value === '0x' || delegated;
        return empty ? 'none' : 'contract';
      });
      const [first] = kinds;
      return first !== undefined && kinds.every((kind) => kind === first) ? first : 'unconfirmed';
    } catch {
      return 'unconfirmed';
    }
  }

  /**
   * Permit2's answers for a permit, each from two sources that agree. A read that cannot be
   * made, or whose sources differ, is left out rather than guessed, and the core blocks a permit
   * that has no answer for one of its tokens.
   */
  async function readPermit2(
    chainId: number,
    json: string,
    owner: string,
  ): Promise<Permit2Answer[]> {
    const queries = deps.permit2Reads?.(json, chainId, owner) ?? [];
    if (queries.length === 0) return [];
    const pair = access.signingPair(chainById(chainId));
    if (pair === null) return [];
    const answers = await Promise.all(
      queries.map(async (query) => {
        const result = await readPermit2Allowance(pair, query.data);
        return result === null ? null : { token: query.token, spender: query.spender, result };
      }),
    );
    return answers.filter((answer) => answer !== null);
  }

  /** Cautions for the spenders and operators the core decoded from the exact bytes. */
  async function spenderCodeCautions(
    chainId: number,
    subjects: readonly RiskSubject[],
  ): Promise<ClientCaution[]> {
    const spenders = subjects.filter((subject) => subject.role === 'spender');
    const found = await Promise.all(spenders.map((subject) => codeOf(chainId, subject.address)));
    return [
      ...(found.includes('none') ? ['spender_is_eoa' as const] : []),
      ...(found.includes('unconfirmed') ? ['sources_disagree' as const] : []),
    ];
  }

  return {
    async sendTransaction(input: SendTransactionInput): Promise<SigningOutcome> {
      const call = callOf(input.transaction);
      if (call === null) return refusedFor('request_invalid');
      let chain;
      try {
        chain = chainById(input.chainId);
      } catch {
        return refusedFor('request_invalid');
      }
      const signer = await signerFor(input.account);
      if (signer === null) return refusedFor('signing_unavailable');

      // Prepared before the intent card: a call the chain would reject cannot reach the sheet,
      // so asking what the user meant first would only end in a refusal they did not expect.
      const prepared = await rerunnable(input.retry, () =>
        prepareCall(access, {
          chain,
          from: input.account as `0x${string}`,
          call,
          nativeToPlainAddress: false,
          assets: assetsOn(chain.id),
          cautions: [],
        }),
      );
      if (!prepared.ok) {
        return refusedFor(
          prepared.reason.kind === 'would-fail' ? 'would_fail' : 'network_unreachable',
        );
      }

      input.onSheet?.();
      let intent = await askIntent(input.requester, 'transaction', chain.id, null, input.signal);
      if (intent === null) return withdrawn(input.signal) ? refused : rejected;

      let unsigned = prepared.prepared.request.unsignedTransaction;
      const approve = approveOf(call);
      // What is actually signed: the exact amount replaces the one the dapp asked for.
      let grantedAmount = approve?.amount ?? 0n;
      const { isBroadGrant, limitApproval } = deps;
      if (
        approve !== null &&
        prompts !== undefined &&
        limitApproval !== undefined &&
        isBroadGrant !== undefined
      ) {
        const known = assetsOn(chain.id).find((asset) =>
          isAddressEqual(asset.token, approve.token),
        );
        const decimals = known?.decimals ?? (await readTokenDecimals(access, chain, approve.token));
        if (isBroadGrant(chain.id, approve.token, approve.amount, decimals)) {
          const balance = (await deps.balanceOf?.(chain.id, approve.token, input.account)) ?? null;
          if (withdrawn(input.signal)) return refused;
          const choice = await prompts.limitApproval({
            requester: input.requester,
            chainId: chain.id,
            token: approve.token,
            spender: approve.spender,
            symbol: known?.symbol ?? null,
            decimals,
            stated:
              intent?.kind === 'approve' && intent.amount !== null ? BigInt(intent.amount) : null,
            balance,
            isBroad: (amount) => isBroadGrant(chain.id, approve.token, amount, decimals),
          });
          if (choice === null) return rejected;
          if (choice.kind === 'exact') {
            const limited = limitApproval(unsigned, choice.amount, decimals);
            if (limited === null) return refusedFor('limit_failed');
            unsigned = limited;
            grantedAmount = choice.amount;
          }
        }
      }

      const note = async (
        outcomeKind: 'granted' | 'blocked',
        hash: string | null,
      ): Promise<void> => {
        if (approve === null || input.onApproval === undefined) return;
        const listed = assetsOn(chain.id).find((asset) =>
          isAddressEqual(asset.token, approve.token),
        );
        const places = listed?.decimals ?? (await readTokenDecimals(access, chain, approve.token));
        input.onApproval({
          outcome: outcomeKind,
          chainId: chain.id,
          token: approve.token,
          spender: approve.spender,
          amount: grantedAmount,
          symbol: listed?.symbol ?? null,
          decimals: places,
          limited: deps.isBroadGrant?.(chain.id, approve.token, grantedAmount, places) === false,
          hash,
        });
      };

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
      for (const caution of await spenderCodeCautions(chain.id, subjects)) cautions.add(caution);
      verdicts = [
        ...verdicts,
        ...(await signedRiskVerdicts(
          deps.risk,
          chain.id,
          subjects,
          async () => prepared.prepared.headBlock ?? (await headOf(chain.id)),
        )),
      ];

      let outcome;
      for (;;) {
        if (withdrawn(input.signal)) return refused;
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
        if (withdrawn(input.signal)) return refused;
        const next = await prompts.mismatch({ requester: input.requester, intent });
        if (next === 'close') return rejected;
        const changed = await askIntent(
          input.requester,
          'transaction',
          chain.id,
          intent,
          input.signal,
        );
        if (changed === null || changed === undefined) return rejected;
        intent = changed;
        cautions.add('intent_changed');
      }
      if (outcome.kind === 'cancelled') return rejected;
      if (outcome.kind === 'unavailable') return refusedFor('signing_unavailable');
      if (outcome.kind === 'blocked') {
        await note('blocked', null);
        return refused;
      }
      if (outcome.kind !== 'signed') return refused;
      // The sheet cannot be closed from here, so a signature made after the site was flagged is
      // dropped and never broadcast.
      if (withdrawn(input.signal)) return refused;

      if (await upgraded(chain.id, implementations)) {
        if (withdrawn(input.signal)) return refused;
        await prompts?.implementationChanged();
        return refused;
      }
      if (withdrawn(input.signal)) return refused;
      const sent = await broadcastTransaction(access, chain, outcome.rawTransaction);
      if (!sent.ok) return refusedFor('send_failed');
      await note('granted', sent.hash);
      return { status: 'signed', result: sent.hash };
    },

    async signPersonalMessage(input: SignPersonalMessageInput): Promise<SigningOutcome> {
      const signer = await signerFor(input.account);
      if (signer === null) return refusedFor('signing_unavailable');
      const head = await readSigningHead(access, input.chainId);
      if (withdrawn(input.signal)) return refused;
      input.onSheet?.();
      const outcome = await signing.signMessage({
        signer,
        chainId: input.chainId,
        messageHex: input.messageHex,
        requester: input.requester,
        head,
      });
      if (outcome.kind === 'cancelled') return rejected;
      if (withdrawn(input.signal)) return refused;
      return messageResult(outcome);
    },

    async signTypedData(input: SignTypedDataInput): Promise<SigningOutcome> {
      if (utf8Length(input.json) > maxTypedDataBytes) return refusedFor('request_invalid');
      const signer = await signerFor(input.account);
      if (signer === null) return refusedFor('signing_unavailable');

      input.onSheet?.();
      let intent = await askIntent(
        input.requester,
        'typed_data',
        input.chainId,
        null,
        input.signal,
      );
      if (intent === null) return withdrawn(input.signal) ? refused : rejected;
      const cautions = new Set<ClientCaution>();
      const subject: SubjectRequest = {
        kind: 'typed_data',
        chainId: input.chainId,
        from: input.account,
        json: input.json,
      };
      // Same two-reader check as an on-chain approve: a permit hands the spender the same right.
      const subjects = deps.riskSubjects?.(subject) ?? [];
      for (const caution of await spenderCodeCautions(input.chainId, subjects))
        cautions.add(caution);
      const verdicts = await signedRiskVerdicts(deps.risk, input.chainId, subjects, () =>
        headOf(input.chainId),
      );
      const head = await readSigningHead(access, input.chainId);
      const permit2Reads = await readPermit2(input.chainId, input.json, input.account);

      let outcome;
      for (;;) {
        if (withdrawn(input.signal)) return refused;
        outcome = await signing.signTypedData({
          signer,
          chainId: input.chainId,
          json: input.json,
          requester: input.requester,
          assets: assetsOn(input.chainId),
          cautions: [...cautions],
          verdicts,
          head,
          permit2Reads,
          ...(intent === undefined ? {} : { intent }),
        });
        const mismatch = outcome.kind === 'blocked' && outcome.reasons.includes(intentMismatch);
        if (!mismatch || prompts === undefined || intent === undefined) break;
        if (withdrawn(input.signal)) return refused;
        const next = await prompts.mismatch({ requester: input.requester, intent });
        if (next === 'close') return rejected;
        const changed = await askIntent(
          input.requester,
          'typed_data',
          input.chainId,
          intent,
          input.signal,
        );
        if (changed === null || changed === undefined) return rejected;
        intent = changed;
        cautions.add('intent_changed');
      }
      if (outcome.kind === 'cancelled') return rejected;
      if (withdrawn(input.signal)) return refused;
      return messageResult(outcome);
    },
  };
}
