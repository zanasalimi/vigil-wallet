//! The data the signing policy takes and returns. Names and shapes follow the FFI contract so
//! `core-ffi` maps them one to one.

use alloy_primitives::{Address, U256};

use crate::vault::{AdminTicket, SafeTx, VaultParams};

pub use crate::decode::{
    DecodedCall, Delegation, Item as SummaryLine, Severity, TypedDataKind, TypedField,
};
pub use crate::reason::ReasonCode;

/// Which key signs. A verdict counts only if it names this signer's address.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Signer {
    /// `m/44'/60'/0'/0/index`, `index < 2^31`.
    Derived { index: u32 },
    /// Slot `0..8` of the imported keys.
    Imported { slot: u8 },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SignRequest {
    /// Unsigned EIP-2718 or EIP-155 legacy encoding.
    Transaction {
        signer: Signer,
        chain_id: u64,
        tx: Vec<u8>,
    },
    PersonalMessage {
        signer: Signer,
        chain_id: u64,
        message: Vec<u8>,
    },
    /// EIP-712 JSON.
    TypedData {
        signer: Signer,
        chain_id: u64,
        json: Vec<u8>,
    },
    /// A Safe transaction the signer approves as one of the Safe's owners. The ticket is how
    /// an admin call the core built itself reaches the policy; nothing else carries one.
    SafeTx {
        signer: Signer,
        tx: SafeTx,
        ticket: Option<AdminTicket>,
    },
    /// The one transaction that creates a vault. The core builds it, including the owner's
    /// signature over the Safe's first transaction, from `params` alone.
    VaultCreate {
        signer: Signer,
        params: VaultParams,
        nonce: u64,
        max_fee_per_gas: U256,
        max_priority_fee_per_gas: U256,
    },
}

impl SignRequest {
    pub const fn signer(&self) -> Signer {
        match self {
            Self::Transaction { signer, .. }
            | Self::PersonalMessage { signer, .. }
            | Self::TypedData { signer, .. }
            | Self::SafeTx { signer, .. }
            | Self::VaultCreate { signer, .. } => *signer,
        }
    }

    pub const fn chain_id(&self) -> u64 {
        match self {
            Self::Transaction { chain_id, .. }
            | Self::PersonalMessage { chain_id, .. }
            | Self::TypedData { chain_id, .. } => *chain_id,
            Self::SafeTx { tx, .. } => tx.chain_id,
            Self::VaultCreate { params, .. } => params.chain_id,
        }
    }
}

/// A signed server response with the request it answers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Verdict {
    pub envelope: Vec<u8>,
    /// Hash of the request that produced the response.
    pub request_hash: Vec<u8>,
    /// Newest head from the app's RPCs minus 64.
    pub min_block: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Requester {
    /// Built by the app's own send flow.
    Wallet,
    /// WalletConnect peer host: lowercase ASCII, IDNs as A-labels, at most 253 characters.
    Dapp { domain: String },
}

/// Token metadata the app read from its token lists or the chain. It is shown only for tokens
/// the core's own list does not have, and then marked as unchecked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AssetInfo {
    pub token: Address,
    /// Sanitised again before display.
    pub symbol: String,
    /// `0..=36`; anything else makes the token's amounts unreadable.
    pub decimals: u8,
    /// What the app believes. The core decides from its own list and ignores this.
    pub listed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChainHead {
    pub base_fee_per_gas: U256,
    pub gas_limit: u64,
    /// Unix seconds of the newest block the app saw. Held against the system clock, which
    /// can be set wrong.
    pub timestamp: u64,
}

/// Which end of a vault this install holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VaultRole {
    Owner,
    Guardian,
}

/// A vault this install is paired for, as the native code reads it from the sealed store.
/// Only the addresses the core needs to recognise the vault's own transactions, and the role
/// this install holds for it: what an owner may do with its own vault, its guardian may not.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VaultRef {
    pub role: VaultRole,
    pub chain_id: u64,
    pub safe: Address,
    pub delay: Address,
    pub canceller: Address,
    /// The guardian recorded when the vault was paired. A request that names a guardian is
    /// held to this one, so a plan the app supplied cannot swap it. The zero address means
    /// none is recorded, which matches nothing.
    pub guardian: Address,
    /// The owner account recorded when the vault was paired. A guardian co-signs a release only
    /// when this is the phone it is paired with, so a second pairing cannot reach this vault.
    pub owner: Address,
}

/// What the app knows besides the bytes. Every field can only add reasons or display data.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignContext {
    pub requester: Requester,
    /// Only codes the registry marks as raised by the app; duplicates are ignored.
    pub client_cautions: Vec<ReasonCode>,
    /// At most [`MAX_ASSETS`].
    pub assets: Vec<AssetInfo>,
    pub head: Option<ChainHead>,
    /// Wei; the OP-stack L1 data fee, shown as an estimate.
    pub l1_fee_estimate: Option<U256>,
    /// What the user said they meant to do. `None` for requests the wallet built itself.
    pub intent: Option<Intent>,
    /// This install's paired vaults; empty when it has none. A guardian signs only for these,
    /// and a wallet never signs a call to one of their cancellers.
    pub vaults: Vec<VaultRef>,
    /// Permit2's answers to the `allowance` calls `permit2_allowance_reads` listed for a
    /// Permit2 permit. A permit whose nonce is not the one Permit2 holds, or whose read is
    /// missing, is blocked: a missing read never counts as a match.
    pub permit2_reads: Vec<Permit2Read>,
}

/// One answer to Permit2's `allowance(owner, token, spender)`: amount, expiration and nonce,
/// one 32-byte word each.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Permit2Read {
    pub token: Address,
    pub spender: Address,
    pub result: Vec<u8>,
}

/// The user's own answer to "What were you trying to do?". The core compares it with what
/// the request does, so a dapp cannot choose both the question and the answer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Intent {
    Send {
        asset: Asset,
        recipient: Address,
        amount: U256,
    },
    Swap {
        sell: Asset,
        sell_amount: U256,
        buy: Asset,
        buy_min: Option<U256>,
    },
    Approve {
        asset: Asset,
        amount: Option<U256>,
    },
    SignIn,
    NotSure,
    /// The one option the core derived from the request's own calldata. The core rebuilds it
    /// from the signed bytes, so nothing the app or a dapp says can shape what it compares.
    Derived,
    /// An option of a different kind than the request, which can never be what it does.
    Decoy(Pretext),
}

/// What a decoy option claims the request is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pretext {
    Claim,
    SignIn,
    /// Moving money to someone, which a signature that moves nothing can never be.
    Send,
    /// Keeping the wallet in order, which no transaction is: the pretext a scam offers where an
    /// airdrop claim would be an honest answer.
    Validate,
}

/// Longest token metadata list the policy accepts.
pub const MAX_ASSETS: usize = 64;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Asset {
    Native,
    Erc20 { token: Address },
    Erc721 { token: Address, token_id: U256 },
    Erc1155 { token: Address, token_id: U256 },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Amount {
    pub asset: Asset,
    /// Base units as a decimal string; signed in deltas.
    pub raw: String,
    /// Full precision with symbol and a true minus, such as "−0.05 ETH". `None` without
    /// readable metadata.
    pub display: Option<String>,
    /// True when the symbol and decimals come from the native coin or the core's own token
    /// list. False when the app supplied them, so they may be shown but not relied on.
    pub metadata_verified: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TokenTransfer {
    pub recipient: Address,
    pub amount: Amount,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TransactionSummary {
    /// `None` for contract creation.
    pub to: Option<Address>,
    /// The verified registry's name for `to`, set only for a call with data. Never a name a
    /// dapp supplied.
    pub to_name: Option<String>,
    pub value: Amount,
    /// Exact ERC-20 `transfer(address,uint256)` calldata.
    pub transfer: Option<TokenTransfer>,
    pub data: Vec<u8>,
    pub nonce: u64,
    pub gas_limit: u64,
    /// The gas price for legacy transactions.
    pub max_fee_per_gas: U256,
    pub max_priority_fee_per_gas: Option<U256>,
    /// `gas_limit × max_fee_per_gas`.
    pub fee_cap: Amount,
    pub l1_fee_estimate: Option<Amount>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SimulationStatus {
    Success,
    /// Decoded `Error(string)` or `Panic(uint256)`, sanitised, at most 120 characters.
    Reverted {
        reason: Option<String>,
    },
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ApprovalStandard {
    Erc20,
    Erc721,
    Erc721All,
    Erc1155All,
    Permit2,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApprovalChange {
    pub standard: ApprovalStandard,
    pub token: Address,
    pub spender: Address,
    pub token_id: Option<U256>,
    pub amount: Option<Amount>,
    pub unlimited: bool,
    pub granted: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Simulation {
    pub status: SimulationStatus,
    pub deltas: Vec<Amount>,
    pub approvals: Vec<ApprovalChange>,
    pub gas_used: u64,
    pub block_number: u64,
    /// The sheet asks for a fresh verdict when fewer than 10 s remain.
    pub expires_at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DomainSummary {
    pub name: Option<String>,
    pub version: Option<String>,
    pub chain_id: String,
    pub verifying_contract: String,
    /// Set only for contracts compiled into the core.
    pub verifying_contract_label: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Grant {
    pub token: Address,
    pub spender: Address,
    pub amount: Amount,
    pub unlimited: bool,
    pub expires_at: Option<u64>,
    pub single_use: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OrderItem {
    pub asset: Asset,
    pub amount: Option<Amount>,
    pub any_of_collection: bool,
    pub recipient: Option<Address>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OrderSummary {
    pub gives: Vec<OrderItem>,
    pub gets: Vec<OrderItem>,
    pub others_get: Vec<OrderItem>,
    pub expires_at: u64,
    pub zone: Option<Address>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TypedDataSummary {
    pub kind: TypedDataKind,
    pub primary_type: String,
    pub domain: DomainSummary,
    pub grants: Vec<Grant>,
    pub order: Option<OrderSummary>,
    pub fields: Vec<TypedField>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SummaryKind {
    Transaction,
    PersonalMessage,
    TypedData,
}

/// Display-ready description of exactly what is signed, built from the request bytes, the
/// verdict that counts and the context.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Summary {
    pub kind: SummaryKind,
    pub requester: Requester,
    pub signer: Signer,
    pub from: Address,
    pub chain_id: u64,
    pub chain_name: String,
    pub transaction: Option<TransactionSummary>,
    /// Personal message, sanitised, full length.
    pub message: Option<String>,
    /// Decoder findings in display order, then the findings the policy adds.
    pub lines: Vec<SummaryLine>,
    /// Only from a verdict that counts for this request.
    pub simulation: Option<Simulation>,
    /// Set when `kind` is `TypedData`.
    pub typed_data: Option<TypedDataSummary>,
    /// The authorisations of a type-4 transaction.
    pub delegations: Vec<Delegation>,
    /// Decoded and nested calls, depth at most three.
    pub calls: Vec<DecodedCall>,
    /// The answer the user gave, echoed so the confirmation covers it.
    pub intent: Option<Intent>,
    /// What the comparison of that answer with the request found; `None` without an answer.
    pub intent_status: Option<IntentResult>,
    /// Set for requests that act on a vault.
    pub vault: Option<VaultSummary>,
    /// Set for a `setApprovalForAll` that grants.
    pub operator_grant: Option<OperatorGrant>,
}

/// A grant that lets an operator move every item the wallet holds in one collection. Read from
/// the decoded call alone, so the names come from the core's own lists and nothing a dapp says.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OperatorGrant {
    pub operator: Address,
    /// The registry's brand for the operator, otherwise its shortened checksummed address.
    pub operator_label: String,
    /// True only when `operator_label` is a name from the core's verified registry, not a short
    /// address.
    pub operator_verified: bool,
    pub collection: Address,
    /// The registry's or token list's name for the collection, otherwise its short address.
    pub collection_label: String,
    /// Always true: this approval has no per-item form.
    pub all_items: bool,
    /// How long it lasts, in words: nothing ends it but a revoke.
    pub lasts: String,
    /// True when the transaction carries no value, so nothing leaves the wallet with it.
    pub leaves_nothing_now: bool,
}

/// How the stated intent compares with the request, decided by the core so no screen has to
/// infer it from other reasons.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IntentResult {
    Matched,
    /// The user picked the option the core derived from the request itself. It says what the
    /// request does, not what the user meant, so it is never `Matched`.
    Acknowledged,
    /// The user picked "Something else", which names what the request is but has nothing to
    /// compare it with. Nothing was checked, so no screen may say it was.
    Described,
    Mismatch,
    /// The user said they were not sure, so there is nothing to compare.
    Unsure,
    /// The request could not be compared, for want of a simulation that ran to the end.
    NotCompared,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VaultActionKind {
    Create,
    ReplaceGuardian,
    /// A Safe transaction that moves funds out of the vault without the waiting period.
    Transfer,
    /// A withdrawal queued in the vault's Delay.
    Queue,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VaultSummary {
    pub safe: Address,
    pub kind: VaultActionKind,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PolicyOutcome {
    Allowed,
    Caution {
        reasons: Vec<ReasonCode>,
    },
    Blocked {
        reasons: Vec<ReasonCode>,
    },
    /// An admin call the core built itself. It needs the password, never presence alone, and the
    /// reasons are shown so the user knows what is being changed.
    Guarded {
        reasons: Vec<ReasonCode>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Prepared {
    pub summary: Summary,
    pub outcome: PolicyOutcome,
    /// See [`crate::policy::signing_digest`].
    pub digest: [u8; 32],
    /// What the user confirms; see [`crate::policy::confirm_digest`].
    pub confirm_digest: [u8; 32],
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum SignError {
    /// Never signable.
    #[error("the request cannot be signed")]
    Refused { reasons: Vec<ReasonCode> },
    /// Red, or an intent mismatch.
    #[error("the request is blocked")]
    Blocked { reasons: Vec<ReasonCode> },
    #[error("the confirmation does not match what is being signed")]
    ConfirmationInvalid,
    #[error("the session is locked")]
    Locked,
    #[error("internal error")]
    Internal,
}
