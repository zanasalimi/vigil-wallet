//! Changes to who controls a vault. The core builds them itself and hands back a ticket for
//! exactly the transaction it built; the signing policy accepts an admin call only with one.

use alloy_primitives::{Address, B256, U256, address, keccak256};

use super::abi::{self, Token};
use super::canceller;
use super::pins::SINGLETON_FACTORY;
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
    let bad = || refused(ReasonCode::MalformedInput);
    if pins::chain_pins(config.chain_id).is_none()
        || new_guardian.is_zero()
        || new_guardian == config.owner
        || new_guardian == config.guardian
        || !is_exactly(owners, &[config.owner, config.guardian])
        || !is_exactly(modules, &[config.delay, config.canceller])
    {
        return Err(bad());
    }
    let prev_owner = previous(owners, config.guardian).ok_or_else(bad)?;
    let prev_module = previous(modules, config.canceller).ok_or_else(bad)?;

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
