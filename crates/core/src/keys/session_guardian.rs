//! The guardian half of a session: its keys, its recovery words and the keys it must never
//! pair with.

use alloy_primitives::Address;
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

use super::GuardianKey;
use super::guardian::{GuardianEntropy, GuardingBook};
use super::slot::{AccountZero, SecretKey};
use super::{Hardware, KeyError, Session};
use crate::derivation::Entropy;
use crate::pairing::{BookError, Frame, PairKey, PairingBook, PairingId, VaultPin};
use crate::signing::address_of;
use crate::vault::VaultSnapshot;

/// Wallet accounts that count as this persona's own. Account indices above this are not
/// offered by the app.
const OWN_ACCOUNTS: u32 = 64;
const GUARDIAN_WORDS: usize = 12;
const WORD_CHECKS: usize = 3;

/// The guardian key a recovered vault names, and the slot blob to store when finding it
/// reserved account 0.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecoveredGuardian {
    pub key: GuardianKey,
    pub resealed_slot: Option<Vec<u8>>,
}

pub(super) fn wallet_keys(entropy: &Entropy) -> Result<Vec<SecretKey>, KeyError> {
    entropy
        .wallet()
        .private_keys(OWN_ACCOUNTS)
        .map_err(|_| KeyError::Internal)
}

impl Session {
    /// The secret of `key`: account 0 for the legacy key, only on a slot that reserves it.
    pub(crate) fn guardian_secret(&self, key: GuardianKey) -> Result<SecretKey, KeyError> {
        match key {
            GuardianKey::Legacy if self.reserves_account_zero() => self
                .entropy()?
                .wallet()
                .private_key(0)
                .map_err(|_| KeyError::Internal),
            GuardianKey::Legacy => Err(KeyError::NotAvailable),
            GuardianKey::Tree { index } => self.guardian()?.key(index),
        }
    }

    pub fn guardian_address(&self, key: GuardianKey) -> Result<Address, KeyError> {
        address_of(&*self.guardian_secret(key)?)
    }

    /// Marks account 0 as the legacy guardian key. Returns the resealed slot.
    pub(crate) fn reserve_account_zero(&mut self) -> Result<Vec<u8>, KeyError> {
        self.contents.account_zero = AccountZero::ReservedForGuarding;
        self.seal()
    }

    /// Reserves account 0 as the legacy guardian key once a recovered vault was found guarded
    /// by it. Returns the resealed slot, or `None` when it was reserved already.
    ///
    /// # Errors
    ///
    /// `NotAvailable` unless `guardian` is this persona's account 0, so a caller cannot take
    /// account 0 away from the wallet for a vault it does not guard.
    pub fn reserve_legacy_guardian(
        &mut self,
        guardian: Address,
    ) -> Result<Option<Vec<u8>>, KeyError> {
        let account_zero = address_of(
            &*self
                .entropy()?
                .wallet()
                .private_key(0)
                .map_err(|_| KeyError::Internal)?,
        )?;
        if account_zero != guardian {
            return Err(KeyError::NotAvailable);
        }
        if self.reserves_account_zero() {
            return Ok(None);
        }
        self.reserve_account_zero().map(Some)
    }

    /// Which of this persona's guardian keys is `guardian` on chain, for a vault recovered from
    /// its code after the words were restored. Every tree key and account 0 are tried, always
    /// all of them. When account 0 matches, it becomes reserved and the resealed slot comes back
    /// with the key.
    pub fn recover_guardian_key(
        &mut self,
        guardian: Address,
    ) -> Result<Option<RecoveredGuardian>, KeyError> {
        let legacy = address_of(
            &*self
                .entropy()?
                .wallet()
                .private_key(0)
                .map_err(|_| KeyError::Internal)?,
        )? == guardian;
        let mut found = None;
        for (index, key) in (0u8..).zip(self.guardian()?.keys()?) {
            if address_of(&key)? == guardian && found.is_none() {
                found = Some(GuardianKey::Tree { index });
            }
        }
        match (found, legacy) {
            (Some(key), _) => Ok(Some(RecoveredGuardian {
                key,
                resealed_slot: None,
            })),
            (None, true) => {
                let resealed = if self.reserves_account_zero() {
                    None
                } else {
                    Some(self.reserve_account_zero()?)
                };
                Ok(Some(RecoveredGuardian {
                    key: GuardianKey::Legacy,
                    resealed_slot: resealed,
                }))
            }
            (None, false) => Ok(None),
        }
    }

    /// Counted password check, then the 12 guardian recovery words separated by spaces, for
    /// the native words window only. Presence alone is not enough: a signature over a fixed
    /// message could be replayed, so the native module asks for presence before this call.
    pub fn reveal_guardian_words(
        &self,
        password: &[u8],
        hardware: &dyn Hardware,
    ) -> Result<Zeroizing<String>, KeyError> {
        self.check_password(password, hardware)?;
        Ok(self.guardian()?.words()?.mnemonic())
    }

    /// The three-word check after the guardian words were shown: each answer is a position
    /// from 0 to 11 and the word's index in the BIP-39 list. All three are compared whatever
    /// the first ones give.
    pub fn check_guardian_words(&self, answers: &[(u8, u16)]) -> Result<bool, KeyError> {
        let mut positions = [false; GUARDIAN_WORDS];
        for (position, _) in answers {
            let seen = positions
                .get_mut(usize::from(*position))
                .ok_or(KeyError::IndexOutOfRange)?;
            if *seen {
                return Err(KeyError::IndexOutOfRange);
            }
            *seen = true;
        }
        if answers.len() != WORD_CHECKS {
            return Err(KeyError::IndexOutOfRange);
        }
        let indices = self.guardian()?.words()?.word_indices();
        let mut all = true;
        for (position, word) in answers {
            let at = usize::from(*position) * 2;
            let stored = indices.get(at..at + 2).ok_or(KeyError::Internal)?;
            all &= bool::from(stored.ct_eq(&word.to_be_bytes()));
        }
        Ok(all)
    }

    /// Replaces this persona's guardian entropy with the one `words` encode and returns the
    /// resealed slot. Refused with `GuardingActive` while `book` still needs a key from
    /// the current words, which the new ones could not derive.
    pub fn restore_guardian_entropy(
        &mut self,
        words: &Entropy,
        book: &dyn GuardingBook,
    ) -> Result<Vec<u8>, KeyError> {
        let restored = GuardianEntropy::from_words(words)?;
        if book.needs_guardian_words() {
            return Err(KeyError::GuardingActive);
        }
        self.contents.guardian = Some(restored);
        self.upgraded = false;
        self.seal()
    }

    /// [`PairingBook::provisional`], refused for a guardian pairing whose key this session no
    /// longer derives, so no vault is pinned that this phone could not act for.
    ///
    /// # Errors
    ///
    /// `NoMatchingKey` for such a pairing; otherwise what the book decides.
    pub fn book_provisional(
        &self,
        book: &PairingBook,
        pairing: &PairingId,
        pin: VaultPin,
    ) -> Result<PairingBook, BookError> {
        self.check_pairing_key(book, pairing)?;
        book.provisional(pairing, pin)
    }

    /// [`PairingBook::joined`], with the check of [`Self::book_provisional`].
    ///
    /// # Errors
    ///
    /// As [`Self::book_provisional`].
    pub fn book_joined(
        &self,
        book: &PairingBook,
        pairing: &PairingId,
        moved: &Frame,
        reads: &VaultSnapshot,
    ) -> Result<PairingBook, BookError> {
        self.check_pairing_key(book, pairing)?;
        book.joined(pairing, moved, reads)
    }

    /// Owner pairings and unknown ids pass: the book decides on those.
    fn check_pairing_key(&self, book: &PairingBook, id: &PairingId) -> Result<(), BookError> {
        let Some(pairing) = book.pairing(id) else {
            return Ok(());
        };
        match pairing.key {
            PairKey::Guardian { key, .. }
                if self.guardian_address(key).ok() != Some(pairing.own) =>
            {
                Err(BookError::NoMatchingKey)
            }
            _ => Ok(()),
        }
    }

    /// Whether `key` is one of this persona's wallet accounts 0 to 63 or guardian keys,
    /// compared in constant time against all of them.
    pub(crate) fn holds_key(&self, key: &[u8; 32]) -> Result<bool, KeyError> {
        let mut own = wallet_keys(&self.entropy()?)?;
        own.extend(self.guardian()?.keys()?);
        Ok(own.iter().fold(false, |found, candidate| {
            found | bool::from(candidate.as_slice().ct_eq(key.as_slice()))
        }))
    }

    /// The addresses one person controls through this phone's two sets of words: wallet accounts
    /// 0 to 63, imported keys and guardian keys 0 to 63 of this persona, and the same accounts and
    /// guardian keys of the second persona derived from it. A phone restored from the same words
    /// and opened with its second password holds the derived ones.
    ///
    /// Always derives the full set, so it costs the same in both personas; check a peer with
    /// [`crate::pairing::check_not_self`].
    pub fn own_keys(&self) -> Result<Vec<Address>, KeyError> {
        let entropy = self.entropy()?;
        let decoy = entropy.decoy().map_err(|_| KeyError::Internal)?;
        let guardian = self.guardian()?;
        let mut keys = wallet_keys(&entropy)?;
        keys.extend(guardian.keys()?);
        keys.extend(wallet_keys(&decoy)?);
        keys.extend(guardian.decoy()?.keys()?);
        keys.extend(
            self.contents
                .imported
                .iter()
                .flatten()
                .map(|key| Zeroizing::new(**key)),
        );
        keys.iter().map(|key| address_of(key)).collect()
    }
}
