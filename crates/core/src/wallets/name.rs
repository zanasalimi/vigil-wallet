//! Wallet names: the one parser for add, rename, watch and import.

use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

use super::{NAME_MAX_BYTES, NAME_MAX_CHARS, WalletKind, WalletList};
use crate::unicode::is_default_ignorable;

/// A wallet's name as the person gave it, after [`WalletName::parse`]. A public label shown
/// on this phone only, not a secret.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WalletName(String);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NameProblem {
    Empty,
    TooLong,
    AddressLike,
    Taken,
}

/// The ignorable set already holds every bidirectional control (U+061C, U+200E/F,
/// U+202A..E, U+2066..9); a test pins that, since reordering text is how a name would be made
/// to read as something else.
fn is_hidden(c: char) -> bool {
    is_default_ignorable(u32::from(c)) || c.is_control()
}

/// Whether the name could pass for an address or a hash, so a poisoned look-alike cannot be
/// given a name that reads like the real address.
fn looks_like_address(name: &str) -> bool {
    let folded: String = name.nfkc().collect::<String>().to_lowercase();
    let chars: Vec<char> = folded.chars().collect();
    let hex_run_from = |start: usize| {
        chars.get(start..).map_or(0, |rest| {
            rest.iter().take_while(|c| c.is_ascii_hexdigit()).count()
        })
    };
    if folded.starts_with("0x") && hex_run_from(2) >= 4 {
        return true;
    }
    // Runs of hex digits and what separates them, in order.
    let mut runs: Vec<(usize, usize)> = Vec::new();
    let mut at = 0;
    while at < chars.len() {
        let run = hex_run_from(at);
        if run > 0 {
            runs.push((at, run));
            at += run;
        } else {
            at += 1;
        }
    }
    if runs.iter().any(|(_, len)| *len >= 10) {
        return true;
    }
    // NFKC has already turned an ellipsis into three dots.
    runs.windows(2).any(|pair| match pair {
        [(start, len), (next, next_len)] if *len >= 3 && *next_len >= 3 => {
            let between = chars.get(start + len..*next).unwrap_or_default();
            between.len() >= 2 && between.iter().all(|c| *c == '.')
        }
        _ => false,
    })
}

impl WalletName {
    /// # Errors
    ///
    /// `Empty` when nothing visible is left, `TooLong` above 24 characters that are not
    /// combining marks or above 96 bytes, `AddressLike` for anything that reads as an address
    /// or a hash. `Taken` is never returned here: uniqueness is the list's to check.
    pub fn parse(input: &str) -> Result<Self, NameProblem> {
        let visible: String = input.nfc().filter(|c| !is_hidden(*c)).collect();
        let collapsed = visible.split_whitespace().collect::<Vec<_>>().join(" ");
        // Removing hidden characters can leave a mark next to a letter it now composes with.
        let name: String = collapsed
            .trim_start_matches(|c| c == ' ' || is_combining_mark(c))
            .nfc()
            .collect();
        if name.is_empty() {
            return Err(NameProblem::Empty);
        }
        let shown = name.chars().filter(|c| !is_combining_mark(*c)).count();
        if shown > NAME_MAX_CHARS || name.len() > NAME_MAX_BYTES {
            return Err(NameProblem::TooLong);
        }
        if looks_like_address(&name) {
            return Err(NameProblem::AddressLike);
        }
        Ok(Self(name))
    }

    /// The name a new entry of `kind` gets when the person gives none: "Main" for the first
    /// entry, then the smallest free "Wallet {n}" from 2, "Watched {n}" or "Imported {n}"
    /// from 1.
    #[must_use]
    pub fn default_for(kind: &WalletKind, list: &WalletList) -> Self {
        if list.occupied().next().is_none() {
            return Self("Main".to_owned());
        }
        let (stem, first) = match kind {
            WalletKind::Derived { .. } => ("Wallet", 2),
            WalletKind::Watch => ("Watched", 1),
            WalletKind::Imported { .. } => ("Imported", 1),
        };
        list.free_name(stem, first)
    }

    /// The name reconcile gives an import slot it lists: "Imported wallet", then
    /// "Imported wallet {n}" from 2.
    pub(crate) fn for_reconciled_import(list: &WalletList) -> Self {
        let plain = Self("Imported wallet".to_owned());
        let folded = plain.folded();
        if list.occupied().all(|entry| entry.name.folded() != folded) {
            return plain;
        }
        list.free_name("Imported wallet", 2)
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// The form two names are compared in: equal folds are the same name.
    pub(super) fn folded(&self) -> String {
        self.0.nfc().collect::<String>().to_lowercase()
    }

    /// For names the core makes itself, which parse by construction.
    pub(super) fn trusted(name: String) -> Self {
        Self(name)
    }
}
