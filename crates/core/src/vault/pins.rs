//! The contracts a vault is made of, as deployed on every supported chain, and the checks the
//! core makes against them. The addresses are the official Safe and Zodiac deployments and
//! are identical on Base Sepolia and Base.

use std::sync::LazyLock;

use alloy_primitives::{Address, B256, U256, address, b256, hex};

pub const SAFE_SINGLETON: Address = address!("29fcB43b46531BcA003ddC8FCB67FFE91900C762");
pub const SAFE_PROXY_FACTORY: Address = address!("4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67");
pub const FALLBACK_HANDLER: Address = address!("fd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99");
pub const MULTISEND_CALL_ONLY: Address = address!("9641d764fc13c8B624c04430C7356C1C7C8102e2");
pub const DELAY_MASTER_COPY: Address = address!("d54895B1121A2eE3f37b502F507631FA1331BED6");
pub const MODULE_PROXY_FACTORY: Address = address!("000000000000aDdB49795b0f9bA5BC298cDda236");
pub const SINGLETON_FACTORY: Address = address!("914d7Fec6aaC8cd542e72Bca78B30650d45643d7");
pub const MULTICALL3: Address = address!("cA11bde05977b3631167028862bE2a173976CA11");

/// Hash of the runtime code of a Safe proxy. The proxy code is the same for every Safe; the
/// singleton it forwards to sits in storage slot zero.
pub const SAFE_PROXY_RUNTIME_HASH: B256 =
    b256!("d7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c");

/// Creation code of `SafeProxy` as the pinned factory returns it from `proxyCreationCode`. The
/// singleton address follows it as one word when a proxy is deployed.
pub static SAFE_PROXY_CREATION_CODE: LazyLock<Vec<u8>> = LazyLock::new(|| {
    hex::decode(include_str!("safe_proxy_creation.hex").trim()).unwrap_or_default()
});

/// Delay: how long a withdrawal stays executable after its cooldown.
pub const DELAY_EXPIRATION_SECS: u32 = 604_800;
pub const COOLDOWNS_SECS: [u32; 2] = [86_400, 172_800];

/// What differs between chains. The contracts do not.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ChainPins {
    pub chain_id: u64,
    /// Wei sent to the guardian so it can pay for a few cancels.
    pub gas_reserve: U256,
    /// Gas limit of the one setup transaction.
    pub gas_limit: u64,
    /// Gas a `cancel` is allowed to use, with room over what it measures at.
    pub cancel_gas_limit: u64,
}

pub const BASE_SEPOLIA: u64 = 84_532;
pub const BASE: u64 = 8_453;

/// Vaults one persona may own. The same caps apply to the real and the decoy persona, so a
/// count cannot tell them apart.
pub const MAX_OWNED_VAULTS: usize = 4;
/// Vaults one persona may guard for other people.
pub const MAX_GUARDED_VAULTS: usize = 8;
/// Vault slots every persona reads and registers on every path, whatever it holds: one per
/// vault it could own or guard, so traffic never shows how many it has or in which role.
pub const VAULT_SLOTS: usize = MAX_OWNED_VAULTS + MAX_GUARDED_VAULTS;

const GAS_RESERVE: U256 = U256::from_limbs([500_000_000_000_000, 0, 0, 0]);
const SETUP_GAS_LIMIT: u64 = 1_500_000;
const CANCEL_GAS_LIMIT: u64 = 150_000;
/// The guardian is warned when its balance pays for fewer cancels than this. One cancel stops one
/// withdrawal and an attacker can queue several, so one is not enough margin. The setup reserve
/// pays for three even at one gwei, far above what Base charges, so a new guardian starts clear.
const LOW_GAS_CANCELS: u64 = 3;

const CHAINS: [ChainPins; 2] = [
    ChainPins {
        chain_id: BASE_SEPOLIA,
        gas_reserve: GAS_RESERVE,
        gas_limit: SETUP_GAS_LIMIT,
        cancel_gas_limit: CANCEL_GAS_LIMIT,
    },
    ChainPins {
        chain_id: BASE,
        gas_reserve: GAS_RESERVE,
        gas_limit: SETUP_GAS_LIMIT,
        cancel_gas_limit: CANCEL_GAS_LIMIT,
    },
];

/// The pins of `chain_id`, or `None` for a chain without vault support.
#[must_use]
pub fn chain_pins(chain_id: u64) -> Option<ChainPins> {
    CHAINS.iter().copied().find(|c| c.chain_id == chain_id)
}

/// A guardian account needs fees for this many cancels at most; more sits there unused.
const TOPUP_CAP_CANCELS: u64 = 10;

/// The most a top-up of a guardian account should send: [`TOPUP_CAP_CANCELS`] cancels at
/// `max_fee_per_gas`. `None` for a chain without vault support.
#[must_use]
pub fn guardian_topup_cap(chain_id: u64, max_fee_per_gas: U256) -> Option<U256> {
    let pins = chain_pins(chain_id)?;
    let gas = U256::from(pins.cancel_gas_limit.saturating_mul(TOPUP_CAP_CANCELS));
    Some(gas.saturating_mul(max_fee_per_gas))
}

/// The balance below which the guardian cannot be sure to stop a burst of withdrawals: the cost of
/// [`LOW_GAS_CANCELS`] cancels at `max_fee_per_gas`. `None` for a chain without vault support.
#[must_use]
pub fn guardian_gas_floor(chain_id: u64, max_fee_per_gas: U256) -> Option<U256> {
    let pins = chain_pins(chain_id)?;
    let gas = U256::from(pins.cancel_gas_limit.saturating_mul(LOW_GAS_CANCELS));
    Some(gas.saturating_mul(max_fee_per_gas))
}
