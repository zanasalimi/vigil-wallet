//! Parsers for data that arrives from outside the app: QR codes, links, pairing URIs and
//! names chosen by third parties. Every parser caps its input size, never panics and
//! returns a typed error instead of guessing.

pub mod address;
pub mod deep_link;
pub mod display;
pub mod eip681;
pub mod walletconnect;

mod uri;
