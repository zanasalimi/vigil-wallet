use thiserror::Error;

use crate::types::ChainId;

/// Failure of a chain data source. Variants carry no provider text: RPC errors can echo
/// request URLs, and those contain the API key.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum SourceError {
    #[error("the log range or result set is over the provider limit")]
    RangeTooLarge,
    #[error("the provider call timed out")]
    Timeout,
    #[error("the provider is unreachable or rate limiting")]
    Transport,
    #[error("the provider rejected the request")]
    Rejected,
    #[error("the provider returned data that does not parse")]
    Malformed,
    #[error("chain {0} is not configured")]
    UnknownChain(ChainId),
    #[error("the HTTP client cannot be built")]
    ClientUnavailable,
}

impl SourceError {
    pub fn is_transient(&self) -> bool {
        matches!(self, Self::Timeout | Self::Transport)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum StoreError {
    #[error("the flag store is unavailable")]
    Unavailable,
}

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum WakeError {
    #[error("the wake could not be delivered")]
    Delivery,
}

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum ListError {
    #[error("the hacked-contracts list could not be read")]
    Unreadable,
    #[error("the hacked-contracts list is over {0} bytes")]
    TooLarge(usize),
    #[error("the hacked-contracts list is not valid JSON of the expected shape")]
    Malformed,
    #[error("unsupported hacked-contracts list version {0}")]
    UnsupportedVersion(u64),
    #[error("the hacked-contracts list has more than {0} entries")]
    TooManyEntries(usize),
    #[error("entry {index} has an invalid {field}")]
    InvalidEntry { index: usize, field: &'static str },
    #[error("entry {0} repeats an earlier chain and address")]
    Duplicate(usize),
}

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum ConfigError {
    #[error("the configuration is invalid: {0}")]
    Invalid(&'static str),
}

#[derive(Debug, Error)]
pub enum WatcherError {
    #[error(transparent)]
    Source(#[from] SourceError),
    #[error(transparent)]
    Store(#[from] StoreError),
    #[error("chain {0} is not configured")]
    UnknownChain(ChainId),
}
