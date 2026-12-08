//! Alerts: the signed flag feed read strictly, and flags matched against what one persona is
//! exposed to. Pure; the signature is verified by the caller before a body reaches here.

mod flags;

pub use flags::{
    Flag, FlagFacts, FlagKind, FlagPage, FlagSeverity, FlagsError, MAX_BODY_LEN, MAX_FLAGS,
    MAX_WATCHER_HEADS, VaultChange, WatcherHead, parse_flags_body,
};
