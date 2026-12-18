//! Alerts: the signed flag feed read strictly, and flags matched against what one persona is
//! exposed to. Pure; the signature is verified by the caller before a body reaches here.

mod flags;
mod matching;
#[cfg(feature = "signer")]
mod wake;

pub use flags::{
    Flag, FlagFacts, FlagKind, FlagPage, FlagSeverity, FlagsError, MAX_BODY_LEN, MAX_FLAGS,
    MAX_WATCHER_HEADS, VaultChange, WatcherHead, parse_flags_body,
};
pub use matching::{
    AlertDraft, AlertKind, AlertRole, Allowance, ChainAddress, OwnCancel, WatchView, WatchedVault,
    match_flags, new_unlimited_approvals,
};
#[cfg(feature = "signer")]
pub use wake::{WakeError, wake_matches_page};
