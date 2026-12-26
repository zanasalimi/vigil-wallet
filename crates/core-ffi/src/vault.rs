//! Vaults on the FFI boundary: the plan, the checks of what is on chain and the calls the app
//! sends. Everything here maps onto `vigil_core::vault`; no rule is decided in this file.
//! Addresses and amounts are strings the same way they are in the policy types and are parsed
//! strictly. The one function that mints an `AdminTicket` is native-only.

use vigil_core::policy::SignError as CoreSignError;
use vigil_core::vault as core;

use crate::frame::{Frame, FrameError, VaultMove};
use crate::guard::guarded;
use crate::policy::{ReasonCode, SignError, parse_address, parse_amount};

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ChainCall {
    /// EIP-55 address.
    pub to: String,
    /// Empty on a read means `eth_getCode` of `to`.
    pub data: Vec<u8>,
    /// Wei, decimal.
    pub value: String,
}

impl From<core::ChainCall> for ChainCall {
    fn from(call: core::ChainCall) -> Self {
        Self {
            to: call.to.to_string(),
            data: call.data,
            value: call.value.to_string(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum VaultField {
    Singleton,
    ProxyCode,
    FallbackHandler,
    Owners,
    Threshold,
    Guard,
    Modules,
    DelayCode,
    DelayOwner,
    DelayAvatar,
    DelayTarget,
    DelayGuard,
    DelayCooldown,
    DelayExpiration,
    DelayModules,
    CancellerCode,
    NotDeployed,
}

impl From<core::VaultField> for VaultField {
    fn from(field: core::VaultField) -> Self {
        match field {
            core::VaultField::Singleton => Self::Singleton,
            core::VaultField::ProxyCode => Self::ProxyCode,
            core::VaultField::FallbackHandler => Self::FallbackHandler,
            core::VaultField::Owners => Self::Owners,
            core::VaultField::Threshold => Self::Threshold,
            core::VaultField::Guard => Self::Guard,
            core::VaultField::Modules => Self::Modules,
            core::VaultField::DelayCode => Self::DelayCode,
            core::VaultField::DelayOwner => Self::DelayOwner,
            core::VaultField::DelayAvatar => Self::DelayAvatar,
            core::VaultField::DelayTarget => Self::DelayTarget,
            core::VaultField::DelayGuard => Self::DelayGuard,
            core::VaultField::DelayCooldown => Self::DelayCooldown,
            core::VaultField::DelayExpiration => Self::DelayExpiration,
            core::VaultField::DelayModules => Self::DelayModules,
            core::VaultField::CancellerCode => Self::CancellerCode,
            core::VaultField::NotDeployed => Self::NotDeployed,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum VaultError {
    #[error("vaults are not available on this network")]
    UnsupportedChain,
    #[error("the waiting period must be 24 or 48 hours")]
    CooldownNotAllowed,
    #[error("the owner and the guardian must be different accounts")]
    SameOwner,
    #[error("an address is empty or invalid")]
    BadAddress,
    #[error("the vault salt must be 32 random bytes")]
    BadSalt,
    #[error("the vault on chain differs from the plan: {field:?}")]
    Mismatch { field: VaultField },
    #[error("internal error")]
    Internal,
}

impl From<core::VaultError> for VaultError {
    fn from(error: core::VaultError) -> Self {
        match error {
            core::VaultError::UnsupportedChain => Self::UnsupportedChain,
            core::VaultError::CooldownNotAllowed => Self::CooldownNotAllowed,
            core::VaultError::SameOwner => Self::SameOwner,
            core::VaultError::BadAddress => Self::BadAddress,
            core::VaultError::BadSalt => Self::BadSalt,
            core::VaultError::Mismatch { field } => Self::Mismatch {
                field: field.into(),
            },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct VaultParams {
    pub chain_id: u64,
    /// EIP-55 address of the owner phone's account.
    pub owner: String,
    /// EIP-55 address of the guardian phone's account.
    pub guardian: String,
    /// 86400 or 172800.
    pub cooldown_secs: u32,
    /// 32 bytes from the system's random source.
    pub salt: Vec<u8>,
}

impl From<&core::VaultParams> for VaultParams {
    fn from(params: &core::VaultParams) -> Self {
        Self {
            chain_id: params.chain_id,
            owner: params.owner.to_string(),
            guardian: params.guardian.to_string(),
            cooldown_secs: params.cooldown_secs,
            salt: params.salt.clone(),
        }
    }
}

impl TryFrom<&VaultParams> for core::VaultParams {
    type Error = SignError;

    fn try_from(params: &VaultParams) -> Result<Self, SignError> {
        Ok(Self {
            chain_id: params.chain_id,
            owner: parse_address(&params.owner)?,
            guardian: parse_address(&params.guardian)?,
            cooldown_secs: params.cooldown_secs,
            salt: params.salt.clone(),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct VaultConfig {
    pub chain_id: u64,
    pub safe: String,
    pub delay: String,
    pub canceller: String,
    pub owner: String,
    pub guardian: String,
    pub cooldown_secs: u32,
    pub expiration_secs: u32,
}

impl From<&core::VaultConfig> for VaultConfig {
    fn from(config: &core::VaultConfig) -> Self {
        Self {
            chain_id: config.chain_id,
            safe: config.safe.to_string(),
            delay: config.delay.to_string(),
            canceller: config.canceller.to_string(),
            owner: config.owner.to_string(),
            guardian: config.guardian.to_string(),
            cooldown_secs: config.cooldown_secs,
            expiration_secs: config.expiration_secs,
        }
    }
}

impl VaultConfig {
    pub(crate) fn parse(&self) -> Result<core::VaultConfig, VaultError> {
        let address = |text: &str| parse_address(text).map_err(|_| VaultError::BadAddress);
        Ok(core::VaultConfig {
            chain_id: self.chain_id,
            safe: address(&self.safe)?,
            delay: address(&self.delay)?,
            canceller: address(&self.canceller)?,
            owner: address(&self.owner)?,
            guardian: address(&self.guardian)?,
            cooldown_secs: self.cooldown_secs,
            expiration_secs: self.expiration_secs,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct VaultPlan {
    pub config: VaultConfig,
    /// Wei the setup sends to the guardian, decimal.
    pub gas_reserve: String,
    pub gas_limit: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct VaultSnapshot {
    /// The results of `vault_read_calls`, in order.
    pub results: Vec<Vec<u8>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum SafeOperation {
    Call,
    DelegateCall,
}

impl From<SafeOperation> for core::Operation {
    fn from(operation: SafeOperation) -> Self {
        match operation {
            SafeOperation::Call => Self::Call,
            SafeOperation::DelegateCall => Self::DelegateCall,
        }
    }
}

impl From<core::Operation> for SafeOperation {
    fn from(operation: core::Operation) -> Self {
        match operation {
            core::Operation::Call => Self::Call,
            core::Operation::DelegateCall => Self::DelegateCall,
        }
    }
}

/// A Safe transaction. Gas, refund and gas token fields do not exist: they are always zero.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SafeTx {
    pub chain_id: u64,
    pub safe: String,
    pub to: String,
    /// Wei, decimal.
    pub value: String,
    pub data: Vec<u8>,
    pub operation: SafeOperation,
    /// The Safe's nonce, decimal.
    pub nonce: String,
}

impl From<&core::SafeTx> for SafeTx {
    fn from(tx: &core::SafeTx) -> Self {
        Self {
            chain_id: tx.chain_id,
            safe: tx.safe.to_string(),
            to: tx.to.to_string(),
            value: tx.value.to_string(),
            data: tx.data.clone(),
            operation: tx.operation.into(),
            nonce: tx.nonce.to_string(),
        }
    }
}

impl TryFrom<&SafeTx> for core::SafeTx {
    type Error = SignError;

    fn try_from(tx: &SafeTx) -> Result<Self, SignError> {
        Ok(Self {
            chain_id: tx.chain_id,
            safe: parse_address(&tx.safe)?,
            to: parse_address(&tx.to)?,
            value: parse_amount(&tx.value)?,
            data: tx.data.clone(),
            operation: tx.operation.into(),
            nonce: parse_amount(&tx.nonce)?,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SafeSignature {
    /// EIP-55 address of the owner that signed.
    pub signer: String,
    /// `r || s || v`, 65 bytes, `v` 27 or 28.
    pub signature: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DelayItem {
    pub to: String,
    pub value: String,
    pub data: Vec<u8>,
    pub operation: SafeOperation,
}

impl TryFrom<&DelayItem> for core::DelayItem {
    type Error = SignError;

    fn try_from(item: &DelayItem) -> Result<Self, SignError> {
        Ok(Self {
            to: parse_address(&item.to)?,
            value: parse_amount(&item.value)?,
            data: item.data.clone(),
            operation: item.operation.into(),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DelayState {
    /// Decimal.
    pub tx_nonce: String,
    /// Decimal.
    pub queue_nonce: String,
    pub cooldown: u64,
    pub expiration: u64,
    pub head_timestamp: u64,
}

impl TryFrom<&DelayState> for core::DelayState {
    type Error = SignError;

    fn try_from(state: &DelayState) -> Result<Self, SignError> {
        Ok(Self {
            tx_nonce: parse_amount(&state.tx_nonce)?,
            queue_nonce: parse_amount(&state.queue_nonce)?,
            cooldown: state.cooldown,
            expiration: state.expiration,
            head_timestamp: state.head_timestamp,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum VaultActionKind {
    Create,
    ReplaceGuardian,
    Transfer,
    Queue,
    Other,
}

impl From<vigil_core::policy::VaultActionKind> for VaultActionKind {
    fn from(kind: vigil_core::policy::VaultActionKind) -> Self {
        use vigil_core::policy::VaultActionKind as Core;
        match kind {
            Core::Create => Self::Create,
            Core::ReplaceGuardian => Self::ReplaceGuardian,
            Core::Transfer => Self::Transfer,
            Core::Queue => Self::Queue,
            Core::Other => Self::Other,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct VaultSummary {
    pub safe: String,
    pub kind: VaultActionKind,
}

impl From<vigil_core::policy::VaultSummary> for VaultSummary {
    fn from(summary: vigil_core::policy::VaultSummary) -> Self {
        Self {
            safe: summary.safe.to_string(),
            kind: summary.kind.into(),
        }
    }
}

/// Proof that the core built a Safe transaction for an admin change. Only the core mints
/// one, so a request that carries one was made by the core.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Object)]
pub struct AdminTicket {
    pub(crate) inner: core::AdminTicket,
}

fn refused(error: CoreSignError) -> SignError {
    error.into()
}

/// Every address, the cancel code hash and the expected state of a new vault, from the two
/// phones' accounts and 32 fresh random bytes.
///
/// # Errors
///
/// A [`VaultError`] for an unsupported chain, a waiting period that is not offered, equal or
/// empty accounts or a salt of the wrong length.
#[uniffi::export]
pub fn vault_plan(params: VaultParams) -> Result<VaultPlan, VaultError> {
    guarded(|| {
        let params = core::VaultParams::try_from(&params).map_err(|_| VaultError::BadAddress)?;
        let plan = core::vault_plan(&params)?;
        Ok(VaultPlan {
            config: (&plan.config).into(),
            gas_reserve: plan.gas_reserve.to_string(),
            gas_limit: plan.gas_limit,
        })
    })
}

/// Wei below which the guardian account may not pay for a burst of cancels, at `max_fee_per_gas`
/// (decimal text). `None` for a chain without vaults or a fee that is not a plain number.
#[uniffi::export]
pub fn guardian_gas_floor(
    chain_id: u64,
    max_fee_per_gas: String,
) -> Result<Option<String>, VaultError> {
    guarded(|| {
        let Ok(fee) = parse_amount(&max_fee_per_gas) else {
            return Ok(None);
        };
        Ok(core::guardian_gas_floor(chain_id, fee).map(|floor| floor.to_string()))
    })
}

/// An inert vault the decoy persona lists. Nobody can move funds through it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PadVault {
    pub chain_id: u64,
    pub safe: String,
    pub delay: String,
    /// The factory calls that deploy it, in order.
    pub steps: Vec<ChainCall>,
}

impl From<core::PadVault> for PadVault {
    fn from(pad: core::PadVault) -> Self {
        Self {
            chain_id: pad.chain_id,
            safe: pad.safe.to_string(),
            delay: pad.delay.to_string(),
            steps: pad
                .steps
                .into_iter()
                .map(|step| ChainCall {
                    to: step.to.to_string(),
                    data: step.data,
                    value: step.value.to_string(),
                })
                .collect(),
        }
    }
}

/// The inert pad vaults of a chain; empty where vaults are not offered.
#[uniffi::export]
pub fn pad_vaults(chain_id: u64) -> Result<Vec<PadVault>, VaultError> {
    guarded(|| {
        Ok(core::pad_vaults(chain_id)
            .into_iter()
            .map(Into::into)
            .collect())
    })
}

/// How many vaults one persona may own. Copy shows the number from here, never its own.
#[uniffi::export]
pub fn max_owned_vaults() -> u32 {
    slot_count(core::MAX_OWNED_VAULTS)
}

/// How many vaults one persona may guard for other people.
#[uniffi::export]
pub fn max_guarded_vaults() -> u32 {
    slot_count(core::MAX_GUARDED_VAULTS)
}

/// How many vault slots every persona reads and registers, whatever it holds.
#[uniffi::export]
pub fn vault_slots() -> u32 {
    slot_count(core::VAULT_SLOTS)
}

fn slot_count(count: usize) -> u32 {
    u32::try_from(count).unwrap_or(u32::MAX)
}

/// The addresses whose balances the guarded slots read while they hold a pad, in slot order;
/// empty where vaults are not offered.
#[uniffi::export]
pub fn pad_guardian_addresses(chain_id: u64) -> Result<Vec<String>, VaultError> {
    guarded(|| {
        Ok(core::pad_guardian_addresses(chain_id)
            .iter()
            .map(ToString::to_string)
            .collect())
    })
}

/// The reads that fetch everything `vault_verify` checks, in order. Empty `data` is
/// `eth_getCode`.
#[uniffi::export]
pub fn vault_read_calls(config: VaultConfig) -> Result<Vec<ChainCall>, VaultError> {
    guarded(|| {
        Ok(core::vault_read_calls(&config.parse()?)
            .into_iter()
            .map(Into::into)
            .collect())
    })
}

/// Checks the results of `vault_read_calls` against the config and the pinned contracts.
#[uniffi::export]
pub fn vault_verify(config: VaultConfig, snapshot: VaultSnapshot) -> Result<(), VaultError> {
    guarded(|| {
        let snapshot = core::VaultSnapshot {
            results: snapshot.results,
        };
        core::vault_verify(&config.parse()?, &snapshot).map_err(Into::into)
    })
}

/// The hash the owners sign: the Safe's own `getTransactionHash`.
#[uniffi::export]
pub fn safe_tx_hash(tx: SafeTx) -> Result<Vec<u8>, SignError> {
    guarded(|| {
        let tx = core::SafeTx::try_from(&tx)?;
        Ok(core::safe_tx_hash(&tx).to_vec())
    })
}

/// `execTransaction` with the signatures sorted as the Safe requires. Each must recover to
/// its signer, and the signers must be distinct owners numbering `threshold`.
#[uniffi::export]
pub fn safe_exec_call(
    tx: SafeTx,
    owners: Vec<String>,
    threshold: u8,
    signatures: Vec<SafeSignature>,
) -> Result<ChainCall, SignError> {
    guarded(|| {
        let tx = core::SafeTx::try_from(&tx)?;
        let owners = owners
            .iter()
            .map(|owner| parse_address(owner))
            .collect::<Result<Vec<_>, _>>()?;
        let signatures = signatures
            .iter()
            .map(|entry| {
                Ok(core::SafeSignature {
                    signer: parse_address(&entry.signer)?,
                    signature: <[u8; 65]>::try_from(entry.signature.as_slice())
                        .map_err(|_| refused_malformed())?,
                })
            })
            .collect::<Result<Vec<_>, SignError>>()?;
        core::safe_exec_call(&tx, &owners, threshold, &signatures)
            .map(Into::into)
            .map_err(refused)
    })
}

fn refused_malformed() -> SignError {
    SignError::Refused {
        reasons: vec![ReasonCode::MalformedInput],
    }
}

/// The Delay's own item hash.
#[uniffi::export]
pub fn delay_item_hash(item: DelayItem) -> Result<Vec<u8>, SignError> {
    guarded(|| {
        let item = core::DelayItem::try_from(&item)?;
        Ok(core::delay_item_hash(&item).to_vec())
    })
}

/// Queues a withdrawal. Refused for a delegate call and for a call to the vault itself.
#[uniffi::export]
pub fn delay_queue_call(config: VaultConfig, item: DelayItem) -> Result<ChainCall, SignError> {
    guarded(|| {
        let config = config.parse().map_err(|_| refused_malformed())?;
        let item = core::DelayItem::try_from(&item)?;
        core::delay_queue_call(&config, &item)
            .map(Into::into)
            .map_err(refused)
    })
}

/// Executes the head item once its waiting period has passed. Anyone may send it.
#[uniffi::export]
pub fn delay_execute_call(config: VaultConfig, item: DelayItem) -> Result<ChainCall, SignError> {
    guarded(|| {
        let config = config.parse().map_err(|_| refused_malformed())?;
        let item = core::DelayItem::try_from(&item)?;
        core::delay_execute_call(&config, &item)
            .map(Into::into)
            .map_err(refused)
    })
}

/// Moves the Delay past items whose time to execute has run out.
#[uniffi::export]
pub fn delay_skip_expired_call(config: VaultConfig) -> Result<ChainCall, VaultError> {
    guarded(|| Ok(core::delay_skip_expired_call(&config.parse()?).into()))
}

/// The guardian's cancel call. `new_tx_nonce` must be above the Delay's `tx_nonce` and no
/// higher than its `queue_nonce`.
#[uniffi::export]
pub fn guardian_cancel_call(
    config: VaultConfig,
    state: DelayState,
    new_tx_nonce: String,
) -> Result<ChainCall, SignError> {
    guarded(|| {
        let config = config.parse().map_err(|_| refused_malformed())?;
        let state = core::DelayState::try_from(&state)?;
        core::guardian_cancel_call(&config, &state, parse_amount(&new_tx_nonce)?)
            .map(Into::into)
            .map_err(refused)
    })
}

/// The Safe transaction that releases the head item before its waiting period ends. Both
/// phones sign it.
#[uniffi::export]
pub fn delay_release_request(
    config: VaultConfig,
    state: DelayState,
    safe_nonce: String,
    item: DelayItem,
) -> Result<SafeTx, SignError> {
    guarded(|| {
        let config = config.parse().map_err(|_| refused_malformed())?;
        let state = core::DelayState::try_from(&state)?;
        let item = core::DelayItem::try_from(&item)?;
        core::delay_release_request(&config, &state, parse_amount(&safe_nonce)?, &item)
            .map(|tx| (&tx).into())
            .map_err(refused)
    })
}

/// A guardian replacement as a Safe transaction, and the vault as it is once the transaction has run.
/// It carries no ticket, so it cannot be signed through the policy; the screens use it to check the
/// transaction another phone proposed.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GuardianReplacement {
    pub tx: SafeTx,
    pub config: VaultConfig,
}

/// The reads of a Safe's owners and modules, parsed.
fn address_list(items: &[String]) -> Result<Vec<alloy_primitives::Address>, SignError> {
    items.iter().map(|item| parse_address(item)).collect()
}

/// Accepts a guardian replacement another phone proposed only if it is exactly what the core builds from
/// these fresh reads for `new_guardian`; the proposer's canceller salt is the one thing taken from it.
/// `owners` and `modules` are reads in the Safe's list order.
///
/// # Errors
///
/// `Refused` when the reads are not this vault's, the new guardian is unusable, or `proposed` differs
/// from the rebuilt transaction in any byte.
#[uniffi::export]
pub fn replace_guardian_tx_matching(
    config: VaultConfig,
    owners: Vec<String>,
    modules: Vec<String>,
    new_guardian: String,
    safe_nonce: String,
    proposed: SafeTx,
) -> Result<GuardianReplacement, SignError> {
    guarded(|| {
        let config = config.parse().map_err(|_| refused_malformed())?;
        let proposed = core::SafeTx::try_from(&proposed)?;
        let request = core::replace_guardian_request_matching(
            &config,
            &address_list(&owners)?,
            &address_list(&modules)?,
            parse_address(&new_guardian)?,
            parse_amount(&safe_nonce)?,
            &proposed,
        )
        .map_err(refused)?;
        Ok(GuardianReplacement {
            tx: (&request.tx).into(),
            config: (&request.config).into(),
        })
    })
}

/// The most a top-up of a guardian account should send at `max_fee_per_gas` (decimal text): ten
/// cancels. Above it the signing sheet raises `guardian_topup_over_cap`. `None` for a chain
/// without vaults or a fee that is not a plain number.
#[uniffi::export]
pub fn guardian_topup_cap(
    chain_id: u64,
    max_fee_per_gas: String,
) -> Result<Option<String>, VaultError> {
    guarded(|| {
        let Ok(fee) = parse_amount(&max_fee_per_gas) else {
            return Ok(None);
        };
        Ok(core::guardian_topup_cap(chain_id, fee).map(|cap| cap.to_string()))
    })
}

/// The vault a move frame or a guardian's vault code names, and the reads that check it on
/// chain. Nothing here is verified: the signature is checked when the frame is used, and the
/// vault itself only by the reads.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MovedVault {
    pub vault: VaultMove,
    pub read_calls: Vec<ChainCall>,
}

/// The configuration of `moved` with no Delay settings yet; the reads do not depend on them.
fn unsettled(moved: &vigil_core::pairing::VaultMove) -> core::VaultConfig {
    core::VaultConfig {
        chain_id: moved.chain_id,
        safe: moved.safe,
        delay: moved.delay,
        canceller: moved.canceller,
        owner: moved.owner,
        guardian: moved.guardian,
        cooldown_secs: 0,
        expiration_secs: 0,
    }
}

/// The vault `frame` names, for a frame that hands one over.
///
/// # Errors
///
/// `Malformed` for any other kind of frame or an address that does not parse.
#[uniffi::export]
pub fn frame_moved_vault(frame: Frame) -> Result<MovedVault, FrameError> {
    guarded(|| {
        let Frame::VaultMove { moved, .. } = frame else {
            return Err(FrameError::Malformed);
        };
        let moved = vigil_core::pairing::VaultMove::try_from(&moved)?;
        Ok(MovedVault {
            vault: moved.into(),
            read_calls: core::vault_read_calls(&unsettled(&moved))
                .into_iter()
                .map(Into::into)
                .collect(),
        })
    })
}

/// The whole configuration of `vault`, with the Delay settings the chain reports, once the
/// reads from `frame_moved_vault` show exactly that vault.
///
/// # Errors
///
/// `BadAddress` for an address that does not parse, otherwise as `vault_verify`.
#[uniffi::export]
pub fn moved_vault_config(
    vault: VaultMove,
    snapshot: VaultSnapshot,
) -> Result<VaultConfig, VaultError> {
    guarded(|| {
        let moved =
            vigil_core::pairing::VaultMove::try_from(&vault).map_err(|_| VaultError::BadAddress)?;
        let config = core::config_from_chain(
            unsettled(&moved),
            &core::VaultSnapshot {
                results: snapshot.results,
            },
        )?;
        Ok((&config).into())
    })
}

#[cfg(feature = "signer")]
mod admin {
    use std::sync::Arc;

    use vigil_core::pairing::{
        BookError, PairedRecord as CoreRecord, PairingBook, VaultKey as PairVaultKey,
    };

    use super::{
        AdminTicket, SafeTx, VaultConfig, address_list, core, parse_address, refused,
        refused_malformed,
    };
    use crate::guard::guarded;
    use crate::policy::{ReasonCode, SignError};
    use crate::signer::{PairedRecord, VaultKey};

    /// A Safe transaction for an admin change, with the ticket that lets the signing policy
    /// treat it as the core's own.
    #[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
    pub struct ReplaceGuardian {
        pub tx: SafeTx,
        pub ticket: Arc<AdminTicket>,
        /// The vault as it is once the transaction has run.
        pub config: VaultConfig,
    }

    /// Retires the guardian's canceller and installs one for `new_guardian`. `owners` and
    /// `modules` are fresh reads in the Safe's list order. Only the native signer can call it.
    ///
    /// # Errors
    ///
    /// `Refused` for reads that are not this vault's or an unusable new guardian.
    #[uniffi::export]
    pub fn replace_guardian_request(
        config: VaultConfig,
        owners: Vec<String>,
        modules: Vec<String>,
        new_guardian: String,
        safe_nonce: String,
    ) -> Result<ReplaceGuardian, SignError> {
        guarded(|| {
            let config = config.parse().map_err(|_| refused_malformed())?;
            let request = core::replace_guardian_request(
                &config,
                &address_list(&owners)?,
                &address_list(&modules)?,
                parse_address(&new_guardian)?,
                super::parse_amount(&safe_nonce)?,
            )
            .map_err(refused)?;
            Ok(ticketed(request))
        })
    }

    /// The guardian's side: the same transaction as the owner's `proposed` one, with a ticket, only if it is
    /// exactly what the core builds from these fresh reads. Only the native signer can call it.
    ///
    /// # Errors
    ///
    /// `Refused` for reads that are not this vault's, or a proposal that differs in any byte.
    #[uniffi::export]
    pub fn replace_guardian_request_matching(
        config: VaultConfig,
        owners: Vec<String>,
        modules: Vec<String>,
        new_guardian: String,
        safe_nonce: String,
        proposed: SafeTx,
    ) -> Result<ReplaceGuardian, SignError> {
        guarded(|| {
            let config = config.parse().map_err(|_| refused_malformed())?;
            let proposed = core::SafeTx::try_from(&proposed)?;
            let request = core::replace_guardian_request_matching(
                &config,
                &address_list(&owners)?,
                &address_list(&modules)?,
                parse_address(&new_guardian)?,
                super::parse_amount(&safe_nonce)?,
                &proposed,
            )
            .map_err(refused)?;
            Ok(ticketed(request))
        })
    }

    /// Owner: the guardian replacement of `vault`, built from the vault as `book` pins it and
    /// the guardian of `successor`, this owner's pairing with the new guardian, so neither comes
    /// from the caller. `owners` and `modules` are fresh reads in the Safe's list order. Only the
    /// native signer can call it.
    ///
    /// # Errors
    ///
    /// `Refused` with `safe_not_paired` unless the book holds `vault` as an owned vault the chain
    /// has shown, with `malformed_input` for an unreadable book or value or a successor that does
    /// not fit, otherwise as [`replace_guardian_request`].
    #[uniffi::export]
    pub fn book_replace_guardian(
        book: Vec<u8>,
        vault: VaultKey,
        successor: PairedRecord,
        owners: Vec<String>,
        modules: Vec<String>,
        safe_nonce: String,
    ) -> Result<ReplaceGuardian, SignError> {
        guarded(|| {
            let book = PairingBook::decode(&book).map_err(|_| refused_malformed())?;
            let vault = PairVaultKey::try_from(&vault).map_err(|_| refused_malformed())?;
            let successor = CoreRecord::try_from(successor).map_err(|_| refused_malformed())?;
            let (config, new_guardian) =
                book.replacement_target(vault, &successor)
                    .map_err(|error| match error {
                        BookError::NotPaired => SignError::Refused {
                            reasons: vec![ReasonCode::SafeNotPaired],
                        },
                        _ => refused_malformed(),
                    })?;
            let request = core::replace_guardian_request(
                &config,
                &address_list(&owners)?,
                &address_list(&modules)?,
                new_guardian,
                super::parse_amount(&safe_nonce)?,
            )
            .map_err(refused)?;
            Ok(ticketed(request))
        })
    }

    fn ticketed(request: core::ReplaceGuardian) -> ReplaceGuardian {
        ReplaceGuardian {
            tx: (&request.tx).into(),
            ticket: Arc::new(AdminTicket {
                inner: request.ticket,
            }),
            config: (&request.config).into(),
        }
    }
}

#[cfg(feature = "signer")]
pub use admin::{
    ReplaceGuardian, book_replace_guardian, replace_guardian_request,
    replace_guardian_request_matching,
};
