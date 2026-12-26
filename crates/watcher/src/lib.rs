//! Global contract monitoring for the blind backend.
//!
//! The watcher reads chain logs, decides which contracts deserve a public flag, and hands the
//! flags to a store. It knows nothing about users: flags are facts about contracts.

#![forbid(unsafe_code)]

pub mod burst;
pub mod config;
pub mod error;
pub mod events;
pub mod facts;
pub mod fixture;
pub mod hacked;
pub mod ingest;
pub mod provider;
mod queue;
pub mod runner;
pub mod source;
pub mod store;
pub mod types;
pub mod wake;
pub mod wake_cap;

pub use config::WatcherConfig;
pub use ingest::Watcher;
