//! secp256k1 signatures and the request digest.

mod digest;
mod eth;

pub use digest::{RequestKind, signing_digest};
pub use eth::{SignatureError, address_of, sign_personal_message, sign_transaction};
