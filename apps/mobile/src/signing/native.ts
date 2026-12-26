import {
  bytesToHex,
  getAddress,
  isAddress,
  isAddressEqual,
  parseTransaction,
  recoverTransactionAddress,
  type Address,
  type Hex,
} from 'viem';

import type {
  OwnReplacementInput,
  ReplaceGuardianInput,
  SafeTxInput,
  SignContextInput,
  SignRequestInput,
  SignResult,
  VerdictInput,
  WalletId,
  WalletsResult,
} from '../../modules/signer';
import type {
  ClientCaution,
  Requester,
  SignerAccount,
  SigningAsset,
  SigningVerdict,
  SigningOutcome,
  TransactionRequest,
  TransactionSigner,
} from './signer';

export interface NativeSigningDeps {
  wallets(): Promise<WalletsResult>;
  isUnlocked(): boolean;
  sign(
    request: SignRequestInput,
    verdicts: VerdictInput[],
    context: SignContextInput,
  ): Promise<SignResult>;
}

export interface MessageRequest {
  walletId: WalletId;
  chainId: number;
  /** Lowercase hex without prefix. The core decides whether it is readable text. */
  messageHex: string;
  requester: Requester;
  /** The newest block the app read, so the core judges expiry by the chain's clock. */
  head?: TransactionRequest['head'];
}

export interface TypedDataRequest {
  walletId: WalletId;
  chainId: number;
  /** The EIP-712 JSON exactly as the dapp sent it. The core hashes these bytes. */
  json: string;
  requester: Requester;
  /** Tokens the app knows, so the core can check the contract the data is addressed to. */
  assets: readonly SigningAsset[];
  cautions?: readonly ClientCaution[];
  verdicts?: readonly SigningVerdict[];
  head?: TransactionRequest['head'];
  /** Permit2's answers to the reads the core listed for this permit, as the nodes sent them. */
  permit2Reads?: readonly Permit2Answer[];
}

/** One answer to Permit2's `allowance(owner, token, spender)`, for the core to read. */
export interface Permit2Answer {
  token: Address;
  spender: Address;
  result: Hex;
}

export type MessageOutcome =
  | { kind: 'signed'; signature: Hex }
  | { kind: 'cancelled' }
  | { kind: 'blocked'; reasons: readonly string[] }
  | { kind: 'locked' }
  | { kind: 'unavailable' };

/** What dapp requests need: transactions, personal messages and typed data. */
export interface DappSigning extends TransactionSigner {
  signMessage(request: MessageRequest): Promise<MessageOutcome>;
  signTypedData(request: TypedDataRequest): Promise<MessageOutcome>;
}

export type NativeSigning = DappSigning &
  VaultSigner & {
    /**
     * The signing wallets, or a rejection when the signer is locked or cannot be read. Unlike accounts(), an empty
     * list here means there are none, so a caller can tell "no wallets" from "could not ask".
     */
    signers(): Promise<readonly SignerAccount[]>;
  };

/**
 * A Safe transaction as fields. The core hashes it, shows what it decodes from these same
 * fields and signs the hash, so what is shown is what is signed.
 */
export interface SafeTxFields {
  chainId: number;
  safe: Address;
  to: Address;
  value: bigint;
  data: Hex;
  operation: 'call' | 'delegate_call';
  nonce: bigint;
}

/** The replacement the signer built, which its signature covers, and the vault once it has run. */
export interface SignedReplacement {
  tx: SafeTxFields;
  after: VaultConfigFields;
}

export type ReplaceGuardianOutcome =
  | (Extract<MessageOutcome, { kind: 'signed' }> & SignedReplacement)
  | Exclude<MessageOutcome, { kind: 'signed' }>;

export interface SafeTxRequest {
  walletId: WalletId;
  tx: SafeTxFields;
}

export interface VaultConfigFields {
  chainId: number;
  safe: Address;
  delay: Address;
  canceller: Address;
  owner: Address;
  guardian: Address;
  cooldownSecs: number;
  expirationSecs: number;
}

export interface ReplaceGuardianRequest {
  walletId: WalletId;
  config: VaultConfigFields;
  /** Fresh `getOwners` and `getModulesPaginated` reads, in the Safe's list order. */
  owners: readonly Address[];
  modules: readonly Address[];
  newGuardian: Address;
  safeNonce: bigint;
  /**
   * Owner only: the id of the pairing that holds the new guardian. The signer then reads the vault's terms and the
   * guardian from its own book and `config` and `newGuardian` serve only to check what comes back.
   */
  successor?: string;
  /** The owner's transaction, on the guardian: signed only if the signer builds exactly this one. */
  proposed?: SafeTxFields;
}

export interface VaultCreateRequest {
  walletId: WalletId;
  chainId: number;
  owner: Address;
  guardian: Address;
  cooldownSecs: number;
  /** 32 random bytes, 0x-prefixed. */
  salt: Hex;
  nonce: number;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  /** Wei the creation sends on to the guardian, as the core planned it. */
  gasReserve: bigint;
}

/** The vault requests, each confirmed on the native sheet the core's summary fills in. */
export interface VaultSigner {
  /** A 65-byte owner signature on a Safe transaction, for the other phone or `safe_exec_call`. */
  signSafeTx(request: SafeTxRequest): Promise<MessageOutcome>;
  /** Core-built admin change; needs the PIN and a 3 second hold on the sheet. */
  signReplaceGuardian(request: ReplaceGuardianRequest): Promise<ReplaceGuardianOutcome>;
  /** The one transaction that creates a vault, signed and ready to broadcast. */
  createVault(request: VaultCreateRequest): Promise<SigningOutcome>;
}

const signatureHexLength = 130;
const safeSignatureHexLength = 130;
const recoveryIds = new Set(['1b', '1c']);

function messageOutcome(result: SignResult | 'locked' | 'unavailable'): MessageOutcome {
  if (result === 'locked') return { kind: 'locked' };
  if (result === 'unavailable') return { kind: 'unavailable' };
  switch (result.status) {
    case 'signed':
      return result.signature.length === signatureHexLength && hexBody.test(result.signature)
        ? { kind: 'signed', signature: `0x${result.signature}` }
        : { kind: 'unavailable' };
    case 'rejected':
      return { kind: 'cancelled' };
    case 'blocked':
      return { kind: 'blocked', reasons: result.reasons };
    case 'stale':
    case 'error':
      return { kind: 'unavailable' };
  }
}
const hexBody = /^(?:[0-9a-f]{2})+$/;

const operations: readonly string[] = ['call', 'delegate_call'];
export function sameSafeTx(a: SafeTxFields, b: SafeTxFields): boolean {
  return (
    a.chainId === b.chainId &&
    isAddressEqual(a.safe, b.safe) &&
    isAddressEqual(a.to, b.to) &&
    a.value === b.value &&
    a.data.toLowerCase() === b.data.toLowerCase() &&
    a.operation === b.operation &&
    a.nonce === b.nonce
  );
}

function safeTxWire(tx: SafeTxFields): SafeTxInput {
  return {
    safe: tx.safe,
    to: tx.to,
    value: tx.value.toString(),
    data: tx.data.slice(2).toLowerCase(),
    operation: tx.operation,
    nonce: tx.nonce.toString(),
  };
}

const decimal = /^(?:0|[1-9][0-9]*)$/;

function addressOf(value: string): Address | null {
  return isAddress(value, { strict: false }) ? getAddress(value) : null;
}

/**
 * The signer mints the replacement, so the transaction it reports is the one its signature covers. It is
 * accepted only for the vault, owner and nonce that were asked for; anything else is treated as no answer.
 */
function signedReplacement(
  replacement: NonNullable<Extract<SignResult, { status: 'signed' }>['replacement']>,
  request: ReplaceGuardianRequest,
): SignedReplacement | null {
  const { tx, config } = replacement;
  const { config: asked } = request;
  const txSafe = addressOf(tx.safe);
  const to = addressOf(tx.to);
  const safe = addressOf(config.safe);
  const delay = addressOf(config.delay);
  const canceller = addressOf(config.canceller);
  const owner = addressOf(config.owner);
  const guardian = addressOf(config.guardian);
  if (
    txSafe === null ||
    to === null ||
    safe === null ||
    delay === null ||
    canceller === null ||
    owner === null ||
    guardian === null ||
    !decimal.test(tx.value) ||
    !decimal.test(tx.nonce) ||
    tx.data !== tx.data.toLowerCase() ||
    !/^(?:[0-9a-f]{2})*$/.test(tx.data) ||
    !operations.includes(tx.operation) ||
    !Number.isSafeInteger(config.cooldownSecs) ||
    !Number.isSafeInteger(config.expirationSecs)
  ) {
    return null;
  }
  if (
    !isAddressEqual(txSafe, asked.safe) ||
    !isAddressEqual(safe, asked.safe) ||
    !isAddressEqual(owner, asked.owner) ||
    !isAddressEqual(delay, asked.delay) ||
    !isAddressEqual(guardian, request.newGuardian) ||
    isAddressEqual(canceller, asked.canceller) ||
    config.cooldownSecs !== asked.cooldownSecs ||
    config.expirationSecs !== asked.expirationSecs ||
    tx.operation !== 'delegate_call' ||
    BigInt(tx.nonce) !== request.safeNonce
  ) {
    return null;
  }
  const signed = {
    chainId: asked.chainId,
    safe: txSafe,
    to,
    value: BigInt(tx.value),
    data: `0x${tx.data}` as const,
    operation: tx.operation,
    nonce: BigInt(tx.nonce),
  };
  // A guardian signs the owner's transaction or nothing: another one would be a signature on something
  // the other phone never asked for.
  if (request.proposed !== undefined && !sameSafeTx(signed, request.proposed)) return null;
  return {
    tx: signed,
    after: {
      chainId: asked.chainId,
      safe,
      delay,
      canceller,
      owner,
      guardian,
      cooldownSecs: config.cooldownSecs,
      expirationSecs: config.expirationSecs,
    },
  };
}

/** The replacement a guardian is asked to approve: fresh reads, the new guardian and the owner's transaction. */
export function guardianReplacementWire(
  request: Pick<
    ReplaceGuardianRequest,
    'config' | 'owners' | 'modules' | 'newGuardian' | 'safeNonce' | 'proposed'
  >,
): ReplaceGuardianInput {
  const { config } = request;
  return {
    config: {
      safe: config.safe,
      delay: config.delay,
      canceller: config.canceller,
      owner: config.owner,
      guardian: config.guardian,
      cooldownSecs: config.cooldownSecs,
      expirationSecs: config.expirationSecs,
    },
    owners: [...request.owners],
    modules: [...request.modules],
    newGuardian: request.newGuardian,
    safeNonce: request.safeNonce.toString(),
    ...(request.proposed === undefined ? {} : { proposed: safeTxWire(request.proposed) }),
  };
}

function replaceGuardianWire(
  request: ReplaceGuardianRequest,
): ReplaceGuardianInput | OwnReplacementInput {
  if (request.successor === undefined) return guardianReplacementWire(request);
  return {
    safe: request.config.safe,
    successor: request.successor,
    owners: [...request.owners],
    modules: [...request.modules],
    safeNonce: request.safeNonce.toString(),
  };
}

function replacementOutcome(
  result: SignResult | 'locked' | 'unavailable',
  request: ReplaceGuardianRequest,
): ReplaceGuardianOutcome {
  const outcome = safeSignatureOutcome(result);
  if (outcome.kind !== 'signed') return outcome;
  if (result === 'locked' || result === 'unavailable' || result.status !== 'signed') {
    return { kind: 'unavailable' };
  }
  const replacement =
    result.replacement === undefined ? null : signedReplacement(result.replacement, request);
  return replacement === null ? { kind: 'unavailable' } : { ...outcome, ...replacement };
}

function safeSignatureOutcome(result: SignResult | 'locked' | 'unavailable'): MessageOutcome {
  if (result !== 'locked' && result !== 'unavailable' && result.status === 'signed') {
    const { signature } = result;
    const valid =
      signature.length === safeSignatureHexLength &&
      hexBody.test(signature) &&
      recoveryIds.has(signature.slice(-2));
    return valid ? { kind: 'signed', signature: `0x${signature}` } : { kind: 'unavailable' };
  }
  return messageOutcome(result);
}

/** The signed creation must be the owner's, at the nonce and fees that were asked for. */
async function isCreationAsked(raw: Hex, request: VaultCreateRequest): Promise<boolean> {
  try {
    const parsed = parseTransaction(raw);
    if (parsed.type !== 'eip1559' || parsed.r === undefined || parsed.s === undefined) return false;
    const signer = await recoverTransactionAddress({
      serializedTransaction: raw as `0x02${string}`,
    });
    return (
      signer.toLowerCase() === request.owner.toLowerCase() &&
      parsed.chainId === request.chainId &&
      parsed.nonce === request.nonce &&
      parsed.maxFeePerGas === request.maxFeePerGas &&
      parsed.maxPriorityFeePerGas === request.maxPriorityFeePerGas &&
      (parsed.value ?? 0n) === request.gasReserve
    );
  } catch {
    return false;
  }
}

function sameTransaction(shown: Hex, signed: Hex): boolean {
  try {
    const wanted = parseTransaction(shown);
    const got = parseTransaction(signed);
    if (got.type !== 'eip1559' || wanted.type !== 'eip1559') return false;
    if (got.r === undefined || got.s === undefined) return false;
    return (
      got.chainId === wanted.chainId &&
      got.nonce === wanted.nonce &&
      got.to?.toLowerCase() === wanted.to?.toLowerCase() &&
      got.value === wanted.value &&
      got.data?.toLowerCase() === wanted.data?.toLowerCase() &&
      got.gas === wanted.gas &&
      got.maxFeePerGas === wanted.maxFeePerGas &&
      got.maxPriorityFeePerGas === wanted.maxPriorityFeePerGas
    );
  } catch {
    return false;
  }
}

function contextOf(
  requester: Requester,
  request?: Partial<
    Pick<TransactionRequest, 'cautions' | 'assets' | 'head' | 'l1FeeEstimate'> & {
      permit2Reads: readonly Permit2Answer[];
    }
  >,
): SignContextInput {
  return {
    requester,
    clientCautions: [...(request?.cautions ?? [])],
    assets: (request?.assets ?? []).map((asset) => ({
      token: asset.token,
      symbol: asset.symbol,
      decimals: asset.decimals,
      listed: asset.listed,
    })),
    head:
      request?.head === undefined || request.head === null
        ? null
        : {
            baseFeePerGas: request.head.baseFeePerGas.toString(),
            gasLimit: request.head.gasLimit.toString(),
            timestamp: request.head.timestamp.toString(),
          },
    l1FeeEstimate: request?.l1FeeEstimate?.toString() ?? null,
    permit2Reads: (request?.permit2Reads ?? []).map((read) => ({
      token: read.token,
      spender: read.spender,
      result: read.result.slice(2).toLowerCase(),
    })),
  };
}

/**
 * The production signer. JavaScript hands the native module the bytes and the context; the
 * native sheet shows the summary the Rust core builds from those same bytes and signs. What
 * comes back is checked once more here, so a result that is not the shown transaction is
 * never passed on.
 */
export function createNativeSigning(native: NativeSigningDeps): NativeSigning {
  // A request without a verdict is treated by the core as unsimulated, which only makes
  // signing harder, so callers pass one only when the backend gave one.
  function verdictsOf(list: readonly SigningVerdict[] | undefined): VerdictInput[] {
    return (list ?? []).map((verdict) => ({
      envelope: verdict.envelope,
      requestHash: verdict.requestHash,
      minBlock: verdict.minBlock,
    }));
  }

  async function call(
    request: SignRequestInput,
    verdicts: VerdictInput[],
    context: SignContextInput,
    retriesLeft: number,
  ): Promise<SignResult | 'locked' | 'unavailable'> {
    let result: SignResult;
    try {
      result = await native.sign(request, verdicts, context);
    } catch {
      return native.isUnlocked() ? 'unavailable' : 'locked';
    }
    if (result.status === 'stale') {
      // The sheet rebuilds from the same bytes and asks again; once is enough to cover a
      // verdict or fee that moved while it was open.
      return retriesLeft > 0 ? call(request, verdicts, context, retriesLeft - 1) : 'unavailable';
    }
    return result;
  }

  async function signers(): Promise<SignerAccount[]> {
    const result = await native.wallets();
    if (result.status === 'locked') throw new Error('The signer is locked.');
    // An unreadable list leaves one wallet that signs.
    const signing =
      result.status === 'ok' ? result.wallets.filter((wallet) => wallet.canSign) : [result.first];
    return signing.map((wallet): SignerAccount => ({
      walletId: wallet.id,
      address: getAddress(wallet.address),
      name: wallet.name,
      kind: wallet.kind,
      ownsVault: wallet.ownsVault,
      accountIndex: wallet.accountIndex,
    }));
  }

  return {
    signers,

    async accounts() {
      try {
        return await signers();
      } catch {
        return [];
      }
    },

    async requestSignature(request): Promise<SigningOutcome> {
      const result = await call(
        {
          kind: 'transaction',
          walletId: request.walletId,
          chainId: String(request.chainId),
          payload: request.unsignedTransaction.slice(2).toLowerCase(),
        },
        verdictsOf(request.verdicts),
        contextOf(request.requester ?? { kind: 'wallet' }, request),
        1,
      );
      if (result === 'locked') return { kind: 'locked' };
      if (result === 'unavailable') return { kind: 'unavailable' };
      switch (result.status) {
        case 'signed': {
          const raw: Hex = `0x${result.signature}`;
          return hexBody.test(result.signature) && sameTransaction(request.unsignedTransaction, raw)
            ? { kind: 'signed', rawTransaction: raw }
            : { kind: 'unavailable' };
        }
        case 'rejected':
          return { kind: 'cancelled' };
        case 'blocked':
          return { kind: 'blocked', reasons: result.reasons };
        case 'stale':
        case 'error':
          return { kind: 'unavailable' };
      }
    },

    async signMessage(request): Promise<MessageOutcome> {
      const result = await call(
        {
          kind: 'personal_message',
          walletId: request.walletId,
          chainId: String(request.chainId),
          payload: request.messageHex,
        },
        [],
        contextOf(request.requester, { head: request.head ?? null }),
        1,
      );
      return messageOutcome(result);
    },

    async signSafeTx(request): Promise<MessageOutcome> {
      const { tx } = request;
      const result = await call(
        {
          kind: 'safe_tx',
          walletId: request.walletId,
          chainId: String(tx.chainId),
          safeTx: {
            safe: tx.safe,
            to: tx.to,
            value: tx.value.toString(),
            data: tx.data.slice(2).toLowerCase(),
            operation: tx.operation,
            nonce: tx.nonce.toString(),
          },
        },
        [],
        contextOf({ kind: 'wallet' }),
        1,
      );
      return safeSignatureOutcome(result);
    },

    async signReplaceGuardian(request): Promise<ReplaceGuardianOutcome> {
      const { config } = request;
      const result = await call(
        {
          kind: 'replace_guardian',
          walletId: request.walletId,
          chainId: String(config.chainId),
          replaceGuardian: replaceGuardianWire(request),
        },
        [],
        contextOf({ kind: 'wallet' }),
        1,
      );
      return replacementOutcome(result, request);
    },

    async createVault(request): Promise<SigningOutcome> {
      if (!/^0x[0-9a-fA-F]{64}$/.test(request.salt)) return { kind: 'unavailable' };
      const result = await call(
        {
          kind: 'vault_create',
          walletId: request.walletId,
          chainId: String(request.chainId),
          vaultCreate: {
            owner: request.owner,
            guardian: request.guardian,
            cooldownSecs: request.cooldownSecs,
            salt: request.salt.slice(2).toLowerCase(),
            nonce: String(request.nonce),
            maxFeePerGas: request.maxFeePerGas.toString(),
            maxPriorityFeePerGas: request.maxPriorityFeePerGas.toString(),
          },
        },
        [],
        contextOf({ kind: 'wallet' }),
        1,
      );
      if (result === 'locked') return { kind: 'locked' };
      if (result === 'unavailable') return { kind: 'unavailable' };
      switch (result.status) {
        case 'signed': {
          const raw: Hex = `0x${result.signature}`;
          return hexBody.test(result.signature) && (await isCreationAsked(raw, request))
            ? { kind: 'signed', rawTransaction: raw }
            : { kind: 'unavailable' };
        }
        case 'rejected':
          return { kind: 'cancelled' };
        case 'blocked':
          return { kind: 'blocked', reasons: result.reasons };
        case 'stale':
        case 'error':
          return { kind: 'unavailable' };
      }
    },

    async signTypedData(request): Promise<MessageOutcome> {
      const result = await call(
        {
          kind: 'typed_data',
          walletId: request.walletId,
          chainId: String(request.chainId),
          payload: bytesToHex(new TextEncoder().encode(request.json)).slice(2),
        },
        verdictsOf(request.verdicts),
        contextOf(request.requester, {
          assets: request.assets,
          cautions: request.cautions ?? [],
          head: request.head ?? null,
          l1FeeEstimate: null,
          permit2Reads: request.permit2Reads ?? [],
        }),
        1,
      );
      return messageOutcome(result);
    },
  };
}
