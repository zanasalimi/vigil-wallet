//! Checking a vault on chain against its plan: before it is shown as protected or accepts a
//! deposit, and again whenever the watcher reports a configuration change.

use alloy_primitives::{Address, U256, address, keccak256};

use super::ChainCall;
use super::abi::{self, Token};
use super::canceller;
use super::pins::{FALLBACK_HANDLER, SAFE_PROXY_RUNTIME_HASH, SAFE_SINGLETON, chain_pins};
use super::plan::{VaultConfig, VaultError, VaultField, delay_runtime};
use crate::decode::abi::Args;

const SENTINEL: Address = address!("0000000000000000000000000000000000000001");
/// Modules a vault may list. A vault has two, so a page this size also shows a third.
const MODULE_PAGE: u64 = 10;
/// Safe stores these in fixed slots: `keccak256("guard_manager.guard.address")` and
/// `keccak256("fallback_manager.handler.address")`.
const GUARD_SLOT: [u8; 32] = [
    0x4a, 0x20, 0x4f, 0x62, 0x0c, 0x8c, 0x5c, 0xcd, 0xca, 0x3f, 0xd5, 0x4d, 0x00, 0x3b, 0xad, 0xd8,
    0x5b, 0xa5, 0x00, 0x43, 0x6a, 0x43, 0x1f, 0x0c, 0xbd, 0xa4, 0xf5, 0x58, 0xc9, 0x3c, 0x34, 0xc8,
];
const FALLBACK_SLOT: [u8; 32] = [
    0x6c, 0x9a, 0x6c, 0x4a, 0x39, 0x28, 0x4e, 0x37, 0xed, 0x1c, 0xf5, 0x3d, 0x33, 0x75, 0x77, 0xd1,
    0x42, 0x12, 0xa4, 0x87, 0x0f, 0xb9, 0x76, 0xa4, 0x36, 0x6c, 0x69, 0x3b, 0x93, 0x99, 0x18, 0xd5,
];

/// The raw results of [`vault_read_calls`], in the same order: code as returned by
/// `eth_getCode`, everything else as the `eth_call` output.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VaultSnapshot {
    pub results: Vec<Vec<u8>>,
}

/// The runtime code a correct canceller for these three addresses has.
#[must_use]
pub fn expected_canceller_code(safe: Address, delay: Address, guardian: Address) -> Vec<u8> {
    canceller::expected_runtime(safe, delay, guardian)
}

/// The guardian of a canceller at `code` that belongs to this Safe and Delay, or `None` when
/// the code is anything else. A server that does not know the vault's owners uses this to tell
/// a vault's canceller from a contract that only claims to be one.
#[must_use]
pub fn canceller_guardian(code: &[u8], safe: Address, delay: Address) -> Option<Address> {
    canceller::guardian_of(code, safe, delay)
}

/// Whether `code` is the runtime of a Delay proxy for the pinned master copy.
#[must_use]
pub fn is_delay_code(code: &[u8]) -> bool {
    code == delay_runtime()
}

fn read(to: Address, signature: &str, tokens: &[Token]) -> ChainCall {
    ChainCall {
        to,
        data: abi::call(signature, tokens),
        value: U256::ZERO,
    }
}

fn code(to: Address) -> ChainCall {
    ChainCall {
        to,
        data: Vec::new(),
        value: U256::ZERO,
    }
}

fn storage(safe: Address, slot: [u8; 32]) -> ChainCall {
    read(
        safe,
        "getStorageAt(uint256,uint256)",
        &[Token::Uint(U256::from_be_bytes(slot)), Token::uint(1_u8)],
    )
}

fn modules(to: Address) -> ChainCall {
    read(
        to,
        "getModulesPaginated(address,uint256)",
        &[Token::Address(SENTINEL), Token::uint(MODULE_PAGE)],
    )
}

/// Every read [`vault_verify`] needs; empty for a chain without a pin.
#[must_use]
pub fn vault_read_calls(config: &VaultConfig) -> Vec<ChainCall> {
    if chain_pins(config.chain_id).is_none() {
        return Vec::new();
    }
    let (safe, delay) = (config.safe, config.delay);
    vec![
        code(safe),
        code(delay),
        code(config.canceller),
        storage(safe, [0; 32]),
        read(safe, "getOwners()", &[]),
        read(safe, "getThreshold()", &[]),
        modules(safe),
        storage(safe, GUARD_SLOT),
        storage(safe, FALLBACK_SLOT),
        read(delay, "owner()", &[]),
        read(delay, "avatar()", &[]),
        read(delay, "target()", &[]),
        read(delay, "guard()", &[]),
        read(delay, "txCooldown()", &[]),
        read(delay, "txExpiration()", &[]),
        modules(delay),
    ]
}

fn mismatch(field: VaultField) -> VaultError {
    VaultError::Mismatch { field }
}

/// A `bytes` return of exactly one word that holds an address, as `getStorageAt` gives.
fn stored_address(result: &[u8]) -> Option<Address> {
    let bytes = Args::new(result).bytes(0)?;
    Args::new(bytes).address(0).filter(|_| bytes.len() == 32)
}

fn single_address(result: &[u8]) -> Option<Address> {
    (result.len() == 32)
        .then(|| Args::new(result).address(0))
        .flatten()
}

fn single_uint(result: &[u8]) -> Option<U256> {
    (result.len() == 32)
        .then(|| Args::new(result).uint(0))
        .flatten()
}

/// The list of a paginated module read, which must have ended at the sentinel.
fn module_page(result: &[u8]) -> Option<Vec<Address>> {
    let args = Args::new(result);
    if args.address(1)? != SENTINEL {
        return None;
    }
    let (body, count) = args.array(0)?;
    (0..count).map(|i| body.address(i)).collect()
}

fn owner_list(result: &[u8]) -> Option<Vec<Address>> {
    let (body, count) = Args::new(result).array(0)?;
    (0..count).map(|i| body.address(i)).collect()
}

/// Whether `found` holds exactly the addresses in `expected`, once each, in any order.
fn same_set(found: &[Address], expected: &[Address]) -> bool {
    found.len() == expected.len()
        && expected
            .iter()
            .all(|a| found.iter().filter(|f| *f == a).count() == 1)
}

/// Checks the snapshot against `config` and the pinned deployments. The first difference is
/// the error; anything that cannot be read counts as a difference.
///
/// # Errors
///
/// `UnsupportedChain` for a chain without a pin, otherwise `Mismatch` naming the first field
/// that differs.
pub fn vault_verify(config: &VaultConfig, snapshot: &VaultSnapshot) -> Result<(), VaultError> {
    if chain_pins(config.chain_id).is_none() {
        return Err(VaultError::UnsupportedChain);
    }
    let [
        safe_code,
        delay_code,
        canceller_code,
        singleton,
        owners,
        threshold,
        safe_modules,
        guard,
        fallback,
        delay_owner,
        avatar,
        target,
        delay_guard,
        cooldown,
        expiration,
        delay_modules,
    ] = snapshot.results.as_slice()
    else {
        return Err(mismatch(VaultField::NotDeployed));
    };
    if safe_code.is_empty() || delay_code.is_empty() || canceller_code.is_empty() {
        return Err(mismatch(VaultField::NotDeployed));
    }
    if keccak256(safe_code) != SAFE_PROXY_RUNTIME_HASH {
        return Err(mismatch(VaultField::ProxyCode));
    }
    if stored_address(singleton) != Some(SAFE_SINGLETON) {
        return Err(mismatch(VaultField::Singleton));
    }
    if stored_address(fallback) != Some(FALLBACK_HANDLER) {
        return Err(mismatch(VaultField::FallbackHandler));
    }
    if !owner_list(owners).is_some_and(|o| same_set(&o, &[config.owner, config.guardian])) {
        return Err(mismatch(VaultField::Owners));
    }
    if single_uint(threshold) != Some(U256::from(2)) {
        return Err(mismatch(VaultField::Threshold));
    }
    if stored_address(guard) != Some(Address::ZERO) {
        return Err(mismatch(VaultField::Guard));
    }
    if !module_page(safe_modules).is_some_and(|m| same_set(&m, &[config.delay, config.canceller])) {
        return Err(mismatch(VaultField::Modules));
    }
    if *delay_code != delay_runtime() {
        return Err(mismatch(VaultField::DelayCode));
    }
    if single_address(delay_owner) != Some(config.safe) {
        return Err(mismatch(VaultField::DelayOwner));
    }
    if single_address(avatar) != Some(config.safe) {
        return Err(mismatch(VaultField::DelayAvatar));
    }
    if single_address(target) != Some(config.safe) {
        return Err(mismatch(VaultField::DelayTarget));
    }
    if single_address(delay_guard) != Some(Address::ZERO) {
        return Err(mismatch(VaultField::DelayGuard));
    }
    if single_uint(cooldown) != Some(U256::from(config.cooldown_secs)) {
        return Err(mismatch(VaultField::DelayCooldown));
    }
    if single_uint(expiration) != Some(U256::from(config.expiration_secs)) {
        return Err(mismatch(VaultField::DelayExpiration));
    }
    if !module_page(delay_modules).is_some_and(|m| same_set(&m, &[config.owner])) {
        return Err(mismatch(VaultField::DelayModules));
    }
    if *canceller_code != expected_canceller_code(config.safe, config.delay, config.guardian) {
        return Err(mismatch(VaultField::CancellerCode));
    }
    Ok(())
}

/// Where the Delay's cooldown and expiration sit in the reads of [`vault_read_calls`].
const COOLDOWN_READ: usize = 13;
const EXPIRATION_READ: usize = 14;

/// `config` with the Delay's cooldown and expiration as the chain reports them, for a vault
/// known by its addresses alone, such as one read from a scanned code. The reads do not depend
/// on those two values, and the whole vault must then pass [`vault_verify`].
///
/// # Errors
///
/// As [`vault_verify`]; `Mismatch` naming the field when a value does not fit.
pub fn config_from_chain(
    config: VaultConfig,
    snapshot: &VaultSnapshot,
) -> Result<VaultConfig, VaultError> {
    let setting = |at: usize, field: VaultField| {
        snapshot
            .results
            .get(at)
            .and_then(|result| single_uint(result))
            .and_then(|value| u32::try_from(value).ok())
            .ok_or(mismatch(field))
    };
    let config = VaultConfig {
        cooldown_secs: setting(COOLDOWN_READ, VaultField::DelayCooldown)?,
        expiration_secs: setting(EXPIRATION_READ, VaultField::DelayExpiration)?,
        ..config
    };
    vault_verify(&config, snapshot)?;
    Ok(config)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn storage_slots_are_the_hashes_the_safe_uses() {
        assert_eq!(GUARD_SLOT, keccak256("guard_manager.guard.address").0);
        assert_eq!(
            FALLBACK_SLOT,
            keccak256("fallback_manager.handler.address").0
        );
    }
}
