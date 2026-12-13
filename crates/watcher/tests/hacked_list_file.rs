//! The committed list is validated on every test run, so a malformed entry fails the pull
//! request that adds it instead of being skipped at start.
#![allow(
    clippy::unwrap_used,
    reason = "a test; a failure should abort it with the parse error"
)]

use std::path::Path;

use vigil_watcher::hacked::HackedList;

#[test]
fn the_committed_hacked_contracts_list_passes_the_schema() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../api/data/hacked-contracts.json");
    HackedList::load(&path).unwrap();
}

#[test]
fn the_committed_watcher_config_is_valid() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("config/watcher.json");
    vigil_watcher::WatcherConfig::from_json(&std::fs::read(path).unwrap()).unwrap();
}
