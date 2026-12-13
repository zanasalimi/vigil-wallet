//! Changes to who controls a vault. The core builds them itself and hands back a ticket for
//! exactly the transaction it built; the signing policy accepts an admin call only with one.

use alloy_primitives::{Address, B256, U256, address, keccak256};

use super::abi::{self, Token};
use super::canceller;
use super::pins::{MULTISEND_CALL_ONLY, SINGLETON_FACTORY};
use super::plan::VaultConfig;
use super::safe::{MultiSendCall, SafeTx, batch_tx};
use super::{pins, refused};
use crate::policy::{ReasonCode, SignError};

const SENTINEL: Address = address!("0000000000000000000000000000000000000001");

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AdminIntent {
    ReplaceGuardian { old: Address, new: Address },
}

/// Proof that the core built a Safe transaction for an admin intent. It cannot be made
/// outside this module, so a request that carries one was minted by [`replace_guardian_request`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AdminTicket {
    intent: AdminIntent,
    tx: SafeTx,
}

impl AdminTicket {
    #[must_use]
    pub const fn intent(&self) -> AdminIntent {
        self.intent
    }

    /// Whether `tx` is, field for field, the transaction this ticket was minted for.
    #[must_use]
    pub fn authorises(&self, tx: &SafeTx) -> bool {
        self.tx == *tx
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReplaceGuardian {
    pub tx: SafeTx,
    pub ticket: AdminTicket,
    /// The vault as it is once the transaction has run.
    pub config: VaultConfig,
}

/// The entry before `target` in a Safe linked list read in order, which the Safe's `swapOwner`
/// and `disableModule` take as their first argument.
fn previous(list: &[Address], target: Address) -> Option<Address> {
    let at = list.iter().position(|a| *a == target)?;
    Some(
        at.checked_sub(1)
            .and_then(|i| list.get(i))
            .copied()
            .unwrap_or(SENTINEL),
    )
}

fn is_exactly(list: &[Address], expected: &[Address]) -> bool {
    list.len() == expected.len()
        && expected
            .iter()
            .all(|a| list.iter().filter(|l| *l == a).count() == 1)
}

/// One Safe transaction that retires the guardian's canceller and installs a new one for
/// `new_guardian`: disable the old canceller, swap the guardian owner, deploy the new canceller
/// and enable it. `owners` and `modules` are fresh reads in the Safe's list order.
///
/// # Errors
///
/// `Refused` when the chain is not supported, the reads are not this vault's owners and
/// modules, or `new_guardian` is empty, the owner or the guardian already in place.
pub fn replace_guardian_request(
    config: &VaultConfig,
    owners: &[Address],
    modules: &[Address],
    new_guardian: Address,
    safe_nonce: U256,
) -> Result<ReplaceGuardian, SignError> {
    // A new salt for every attempt keeps a canceller address from ever being reused for the same
    // guardian, and ties the deployment to this Safe transaction. The random part matters for a
    // retry: the deployer refuses code that already exists, so anyone who deploys the canceller
    // first makes the batch revert, and a retry with the same salt would revert the same way.
    let mut fresh = [0u8; 32];
    getrandom::fill(&mut fresh).map_err(|_| refused(ReasonCode::MalformedInput))?;
    replace_guardian_request_with(config, owners, modules, new_guardian, safe_nonce, &fresh)
}

/// [`replace_guardian_request`] with the random bytes of the canceller's salt given instead of
/// drawn, so a caller that needs the same transaction twice, such as a fixture, can have it. The
/// app must use [`replace_guardian_request`]: reusing the bytes reuses the canceller's address.
///
/// # Errors
///
/// As [`replace_guardian_request`].
pub fn replace_guardian_request_with(
    config: &VaultConfig,
    owners: &[Address],
    modules: &[Address],
    new_guardian: Address,
    safe_nonce: U256,
    fresh: &[u8; 32],
) -> Result<ReplaceGuardian, SignError> {
    let salt: B256 = keccak256(
        [
            b"vigil-guardian-replacement-v1".as_slice(),
            config.safe.as_slice(),
            new_guardian.as_slice(),
            &safe_nonce.to_be_bytes::<32>(),
            fresh,
        ]
        .concat(),
    );
    build(config, owners, modules, new_guardian, safe_nonce, salt)
}

/// The replacement another phone proposed, accepted only if it is exactly what this phone builds from its
/// own reads of the vault. The canceller's salt is the one thing taken from the proposal, because the
/// proposer drew it at random; every other byte comes from the caller's inputs, and the proposal must equal
/// the rebuilt transaction in full. This is how the guardian checks the owner's request before signing it.
///
/// # Errors
///
/// `Refused` when the proposal is not a replacement batch, differs from the rebuilt one in any byte, or
/// the inputs are not this vault's.
pub fn replace_guardian_request_matching(
    config: &VaultConfig,
    owners: &[Address],
    modules: &[Address],
    new_guardian: Address,
    safe_nonce: U256,
    proposed: &SafeTx,
) -> Result<ReplaceGuardian, SignError> {
    let (salt, _) =
        proposed_parts(&proposed.data).ok_or_else(|| refused(ReasonCode::MalformedInput))?;
    let built = build(config, owners, modules, new_guardian, safe_nonce, salt)?;
    if built.tx != *proposed {
        return Err(refused(ReasonCode::MalformedInput));
    }
    Ok(built)
}

/// The canceller's salt and the new guardian in a `multiSend(bytes)` batch laid out as the builder lays
/// it out: the first 32 bytes of the data sent to the deployer, and the last argument of the `swapOwner`
/// call before it. None for anything that does not decode that way.
fn proposed_parts(data: &[u8]) -> Option<(B256, Address)> {
    let word = |at: usize| -> Option<usize> {
        let bytes = data.get(at..at.checked_add(32)?)?;
        usize::try_from(U256::from_be_slice(bytes)).ok()
    };
    // Selector, then the offset of the bytes argument, its length and the packed calls.
    if word(4)? != 32 {
        return None;
    }
    let packed_len = word(36)?;
    let packed = data.get(68..68usize.checked_add(packed_len)?)?;
    let mut rest = packed;
    let mut guardian = None;
    for index in 0..3 {
        // Operation, target, value, length, then the data.
        let length = usize::try_from(U256::from_be_slice(rest.get(53..85)?)).ok()?;
        let end = 85usize.checked_add(length)?;
        let call = rest.get(..end)?;
        if index == 1 {
            // The selector, then the previous owner, the old guardian and the new one.
            guardian = Some(Address::from_slice(
                call.get(85 + 4 + 64 + 12..85 + 4 + 96)?,
            ));
        }
        if index == 2 {
            if call.get(1..21)? != SINGLETON_FACTORY.as_slice() {
                return None;
            }
            return Some((B256::from_slice(call.get(85..117)?), guardian?));
        }
        rest = rest.get(end..)?;
    }
    None
}

/// What a replacement installs: the new guardian and the canceller deployed for it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Installed {
    pub guardian: Address,
    pub canceller: Address,
}

/// What a Safe transaction installs, when it is exactly the replacement this core builds for
/// `config`'s vault. The salt and new guardian are read from the batch and everything else is rebuilt, so
/// one changed byte, another target or a payment out of the vault gives None. The Safe's owner and module
/// lists are taken in either order because the order is the chain's and only moves the `prev` arguments.
#[must_use]
pub fn replacement_guardian(
    config: &VaultConfig,
    to: Address,
    value: U256,
    data: &[u8],
    operation: u8,
) -> Option<Installed> {
    if operation != 1 || to != MULTISEND_CALL_ONLY || !value.is_zero() {
        return None;
    }
    let (salt, new_guardian) = proposed_parts(data)?;
    for owners in [
        [config.owner, config.guardian],
        [config.guardian, config.owner],
    ] {
        for modules in [
            [config.delay, config.canceller],
            [config.canceller, config.delay],
        ] {
            // The nonce is not part of the call data, so any value rebuilds the same bytes.
            let built = build(config, &owners, &modules, new_guardian, U256::ZERO, salt).ok()?;
            if built.tx.data == data {
                return Some(Installed {
                    guardian: new_guardian,
                    canceller: built.config.canceller,
                });
            }
        }
    }
    None
}

fn build(
    config: &VaultConfig,
    owners: &[Address],
    modules: &[Address],
    new_guardian: Address,
    safe_nonce: U256,
    salt: B256,
) -> Result<ReplaceGuardian, SignError> {
    let bad = || refused(ReasonCode::MalformedInput);
    if pins::chain_pins(config.chain_id).is_none()
        || new_guardian.is_zero()
        || new_guardian == config.owner
        || new_guardian == config.guardian
        // Contracts of this vault, and the entry the Safe's lists start from, cannot be owners.
        || new_guardian == config.safe
        || new_guardian == config.delay
        || new_guardian == config.canceller
        || new_guardian == SENTINEL
        || !is_exactly(owners, &[config.owner, config.guardian])
        || !is_exactly(modules, &[config.delay, config.canceller])
    {
        return Err(bad());
    }
    let prev_owner = previous(owners, config.guardian).ok_or_else(bad)?;
    let prev_module = previous(modules, config.canceller).ok_or_else(bad)?;

    let new_canceller = canceller::address(config.safe, config.delay, new_guardian, salt);
    let deploy = [
        salt.as_slice(),
        &canceller::init_code(config.safe, config.delay, new_guardian),
    ]
    .concat();
    let own = |data: Vec<u8>| MultiSendCall {
        to: config.safe,
        value: U256::ZERO,
        data,
    };
    let calls = [
        own(abi::call(
            "disableModule(address,address)",
            &[
                Token::Address(prev_module),
                Token::Address(config.canceller),
            ],
        )),
        own(abi::call(
            "swapOwner(address,address,address)",
            &[
                Token::Address(prev_owner),
                Token::Address(config.guardian),
                Token::Address(new_guardian),
            ],
        )),
        MultiSendCall {
            to: SINGLETON_FACTORY,
            value: U256::ZERO,
            data: deploy,
        },
        own(abi::call(
            "enableModule(address)",
            &[Token::Address(new_canceller)],
        )),
    ];
    let tx = batch_tx(config.chain_id, config.safe, safe_nonce, &calls);
    let ticket = AdminTicket {
        intent: AdminIntent::ReplaceGuardian {
            old: config.guardian,
            new: new_guardian,
        },
        tx: tx.clone(),
    };
    Ok(ReplaceGuardian {
        tx,
        ticket,
        config: VaultConfig {
            guardian: new_guardian,
            canceller: new_canceller,
            ..config.clone()
        },
    })
}
