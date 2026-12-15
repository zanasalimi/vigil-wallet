//! A vault's plan: the addresses its contracts will have, and the single transaction that
//! deploys and configures all of them.

use alloy_primitives::{Address, B256, U256, keccak256};
use alloy_rlp::{Encodable, Header};

use super::abi::{self, Token};
use super::canceller;
use super::pins::{
    COOLDOWNS_SECS, DELAY_EXPIRATION_SECS, DELAY_MASTER_COPY, FALLBACK_HANDLER,
    MODULE_PROXY_FACTORY, MULTICALL3, SAFE_PROXY_CREATION_CODE, SAFE_PROXY_FACTORY, SAFE_SINGLETON,
    SINGLETON_FACTORY, chain_pins,
};
use super::safe::{MultiSendCall, SafeTx, batch_tx};
use super::{ChainCall, refused};
use crate::policy::{ReasonCode, SignError};

/// Where a configuration read differs from what the pins and the config require.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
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

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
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
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VaultParams {
    pub chain_id: u64,
    pub owner: Address,
    pub guardian: Address,
    pub cooldown_secs: u32,
    /// 32 bytes from the system's random source.
    pub salt: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VaultConfig {
    pub chain_id: u64,
    pub safe: Address,
    pub delay: Address,
    pub canceller: Address,
    pub owner: Address,
    pub guardian: Address,
    pub cooldown_secs: u32,
    pub expiration_secs: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VaultPlan {
    pub config: VaultConfig,
    /// Wei the setup sends to the guardian.
    pub gas_reserve: U256,
    pub gas_limit: u64,
}

fn salt_of(params: &VaultParams) -> Result<B256, VaultError> {
    B256::try_from(params.salt.as_slice()).map_err(|_| VaultError::BadSalt)
}

pub(super) fn safe_initializer(owner: Address) -> Vec<u8> {
    abi::call(
        "setup(address[],uint256,address,bytes,address,address,uint256,address)",
        &[
            Token::Array(vec![Token::Address(owner)]),
            Token::uint(1_u8),
            Token::Address(Address::ZERO),
            Token::Bytes(Vec::new()),
            Token::Address(FALLBACK_HANDLER),
            Token::Address(Address::ZERO),
            Token::uint(0_u8),
            Token::Address(Address::ZERO),
        ],
    )
}

pub(super) fn delay_initializer(safe: Address, cooldown: u32, expiration: u32) -> Vec<u8> {
    let params = abi::encode(&[
        Token::Address(safe),
        Token::Address(safe),
        Token::Address(safe),
        Token::uint(cooldown),
        Token::uint(expiration),
    ]);
    abi::call("setUp(bytes)", &[Token::Bytes(params)])
}

/// The ERC-1167 clone the module proxy factory deploys: creation code, then the runtime code.
fn delay_clone(master: Address) -> (Vec<u8>, Vec<u8>) {
    let runtime = [
        &[0x36, 0x3d, 0x3d, 0x37, 0x3d, 0x3d, 0x3d, 0x36, 0x3d, 0x73][..],
        master.as_slice(),
        &[
            0x5a, 0xf4, 0x3d, 0x82, 0x80, 0x3e, 0x90, 0x3d, 0x91, 0x60, 0x2b, 0x57, 0xfd, 0x5b,
            0xf3,
        ],
    ]
    .concat();
    let creation = [
        &[0x60, 0x2d, 0x80, 0x60, 0x09, 0x3d, 0x39, 0x3d, 0xf3][..],
        runtime.as_slice(),
    ]
    .concat();
    (creation, runtime)
}

/// Runtime code of a Delay proxy for the pinned master copy.
pub(crate) fn delay_runtime() -> Vec<u8> {
    delay_clone(DELAY_MASTER_COPY).1
}

/// `keccak256(keccak256(initializer) ++ saltNonce)`, the salt both factories derive.
fn factory_salt(initializer: &[u8], salt: B256) -> B256 {
    keccak256([keccak256(initializer).as_slice(), salt.as_slice()].concat())
}

pub(super) fn safe_address(owner: Address, salt: B256) -> Address {
    let mut deployment = SAFE_PROXY_CREATION_CODE.clone();
    deployment.extend_from_slice(SAFE_SINGLETON.into_word().as_slice());
    SAFE_PROXY_FACTORY.create2(
        factory_salt(&safe_initializer(owner), salt),
        keccak256(deployment),
    )
}

pub(super) fn delay_address(safe: Address, cooldown: u32, salt: B256) -> Address {
    let initializer = delay_initializer(safe, cooldown, DELAY_EXPIRATION_SECS);
    MODULE_PROXY_FACTORY.create2(
        factory_salt(&initializer, salt),
        keccak256(delay_clone(DELAY_MASTER_COPY).0),
    )
}

/// The addresses of the three contracts and the numbers of the setup transaction, all fixed by
/// `params` and the pinned deployments. Both phones run this and compare.
///
/// # Errors
///
/// The first thing that makes `params` unusable.
pub fn vault_plan(params: &VaultParams) -> Result<VaultPlan, VaultError> {
    let pins = chain_pins(params.chain_id).ok_or(VaultError::UnsupportedChain)?;
    if !COOLDOWNS_SECS.contains(&params.cooldown_secs) {
        return Err(VaultError::CooldownNotAllowed);
    }
    if params.owner.is_zero() || params.guardian.is_zero() {
        return Err(VaultError::BadAddress);
    }
    if params.owner == params.guardian {
        return Err(VaultError::SameOwner);
    }
    let salt = salt_of(params)?;
    let safe = safe_address(params.owner, salt);
    let delay = delay_address(safe, params.cooldown_secs, salt);
    let canceller = canceller::address(safe, delay, params.guardian, salt);
    Ok(VaultPlan {
        config: VaultConfig {
            chain_id: params.chain_id,
            safe,
            delay,
            canceller,
            owner: params.owner,
            guardian: params.guardian,
            cooldown_secs: params.cooldown_secs,
            expiration_secs: DELAY_EXPIRATION_SECS,
        },
        gas_reserve: pins.gas_reserve,
        gas_limit: pins.gas_limit,
    })
}

/// The Safe transaction at nonce zero that the owner signs in advance: it enables the Delay and
/// the canceller as modules, lets the owner account queue on the Delay and adds the guardian
/// as the second owner with a threshold of two.
#[must_use]
pub fn setup_safe_tx(plan: &VaultPlan) -> SafeTx {
    let c = &plan.config;
    let enable = |module: Address| abi::call("enableModule(address)", &[Token::Address(module)]);
    let calls = [
        MultiSendCall {
            to: c.safe,
            value: U256::ZERO,
            data: enable(c.delay),
        },
        MultiSendCall {
            to: c.safe,
            value: U256::ZERO,
            data: enable(c.canceller),
        },
        MultiSendCall {
            to: c.delay,
            value: U256::ZERO,
            data: enable(c.owner),
        },
        MultiSendCall {
            to: c.safe,
            value: U256::ZERO,
            data: abi::call(
                "addOwnerWithThreshold(address,uint256)",
                &[Token::Address(c.guardian), Token::uint(2_u8)],
            ),
        },
    ];
    batch_tx(c.chain_id, c.safe, U256::ZERO, &calls)
}

/// One call of the setup batch.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SetupStep {
    pub to: Address,
    pub value: U256,
    pub data: Vec<u8>,
}

/// The five calls of the setup batch in the order they run: create the Safe, create the Delay,
/// deploy the canceller, run the owner's pre-signed setup, fund the guardian.
///
/// # Errors
///
/// `Refused` when `salt` is not 32 bytes.
pub fn setup_steps(
    plan: &VaultPlan,
    salt: &[u8],
    owner_signature: &[u8; 65],
) -> Result<Vec<SetupStep>, SignError> {
    let salt = B256::try_from(salt).map_err(|_| refused(ReasonCode::MalformedInput))?;
    let c = &plan.config;
    let setup = setup_safe_tx(plan);
    let exec = abi::call(
        "execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)",
        &[
            Token::Address(setup.to),
            Token::Uint(setup.value),
            Token::Bytes(setup.data),
            Token::uint(setup.operation.code()),
            Token::uint(0_u8),
            Token::uint(0_u8),
            Token::uint(0_u8),
            Token::Address(Address::ZERO),
            Token::Address(Address::ZERO),
            Token::Bytes(owner_signature.to_vec()),
        ],
    );
    let create_safe = abi::call(
        "createProxyWithNonce(address,bytes,uint256)",
        &[
            Token::Address(SAFE_SINGLETON),
            Token::Bytes(safe_initializer(c.owner)),
            Token::Uint(salt.into()),
        ],
    );
    let create_delay = abi::call(
        "deployModule(address,bytes,uint256)",
        &[
            Token::Address(DELAY_MASTER_COPY),
            Token::Bytes(delay_initializer(
                c.safe,
                c.cooldown_secs,
                c.expiration_secs,
            )),
            Token::Uint(salt.into()),
        ],
    );
    // The singleton factory takes the salt and then the init code, with no function selector.
    let create_canceller = [
        salt.as_slice(),
        &canceller::init_code(c.safe, c.delay, c.guardian),
    ]
    .concat();
    let step = |to: Address, value: U256, data: Vec<u8>| SetupStep { to, value, data };
    Ok(vec![
        step(SAFE_PROXY_FACTORY, U256::ZERO, create_safe),
        step(MODULE_PROXY_FACTORY, U256::ZERO, create_delay),
        step(SINGLETON_FACTORY, U256::ZERO, create_canceller),
        step(c.safe, U256::ZERO, exec),
        step(c.guardian, plan.gas_reserve, Vec::new()),
    ])
}

/// The Multicall3 call that creates the Safe, the Delay and the canceller, runs the owner's
/// pre-signed setup and funds the guardian, all or nothing.
///
/// # Errors
///
/// `Refused` when `salt` is not 32 bytes.
pub fn setup_batch(
    plan: &VaultPlan,
    salt: &[u8],
    owner_signature: &[u8; 65],
) -> Result<ChainCall, SignError> {
    let entries = setup_steps(plan, salt, owner_signature)?
        .into_iter()
        .map(|step| {
            Token::Tuple(vec![
                Token::Address(step.to),
                Token::Bool(false),
                Token::Uint(step.value),
                Token::Bytes(step.data),
            ])
        })
        .collect();
    Ok(ChainCall {
        to: MULTICALL3,
        data: abi::call(
            "aggregate3Value((address,bool,uint256,bytes)[])",
            &[Token::Array(entries)],
        ),
        value: plan.gas_reserve,
    })
}

/// The unsigned EIP-1559 transaction that sends [`setup_batch`].
///
/// # Errors
///
/// As [`setup_batch`].
pub fn setup_transaction(
    plan: &VaultPlan,
    salt: &[u8],
    owner_signature: &[u8; 65],
    nonce: u64,
    max_fee_per_gas: U256,
    max_priority_fee_per_gas: U256,
) -> Result<Vec<u8>, SignError> {
    let call = setup_batch(plan, salt, owner_signature)?;
    Ok(encode_eip1559(&Eip1559 {
        chain_id: plan.config.chain_id,
        nonce,
        max_priority_fee_per_gas,
        max_fee_per_gas,
        gas_limit: plan.gas_limit,
        to: call.to,
        value: call.value,
        data: &call.data,
    }))
}

/// The plan and the setup transaction with an all-zero owner signature. Its length and every
/// other byte but those 65 are what the user is shown and confirms; the real signature is
/// deterministic from the same inputs and is only added at signing time.
///
/// # Errors
///
/// The first thing wrong with `params`.
pub fn setup_preview(
    params: &VaultParams,
    nonce: u64,
    max_fee_per_gas: U256,
    max_priority_fee_per_gas: U256,
) -> Result<(VaultPlan, Vec<u8>), VaultError> {
    let plan = vault_plan(params)?;
    let raw = setup_transaction(
        &plan,
        &params.salt,
        &[0; 65],
        nonce,
        max_fee_per_gas,
        max_priority_fee_per_gas,
    )
    .map_err(|_| VaultError::BadSalt)?;
    Ok((plan, raw))
}

pub(crate) struct Eip1559<'a> {
    pub chain_id: u64,
    pub nonce: u64,
    pub max_priority_fee_per_gas: U256,
    pub max_fee_per_gas: U256,
    pub gas_limit: u64,
    pub to: Address,
    pub value: U256,
    pub data: &'a [u8],
}

fn rlp<T: Encodable + ?Sized>(value: &T) -> Vec<u8> {
    let mut out = Vec::new();
    value.encode(&mut out);
    out
}

/// RLP of a scalar: its big-endian bytes without leading zeros.
fn rlp_scalar(value: U256) -> Vec<u8> {
    let bytes = value.to_be_bytes::<32>();
    let start = bytes.iter().position(|b| *b != 0).unwrap_or(bytes.len());
    rlp(bytes.get(start..).unwrap_or_default())
}

pub(crate) fn encode_eip1559(tx: &Eip1559<'_>) -> Vec<u8> {
    let fields = [
        rlp(&tx.chain_id),
        rlp(&tx.nonce),
        rlp_scalar(tx.max_priority_fee_per_gas),
        rlp_scalar(tx.max_fee_per_gas),
        rlp(&tx.gas_limit),
        rlp(tx.to.as_slice()),
        rlp_scalar(tx.value),
        rlp(tx.data),
        // An empty access list.
        vec![0xc0],
    ];
    let payload_length = fields.iter().map(Vec::len).sum();
    let mut out = vec![0x02];
    Header {
        list: true,
        payload_length,
    }
    .encode(&mut out);
    for field in &fields {
        out.extend_from_slice(field);
    }
    out
}
