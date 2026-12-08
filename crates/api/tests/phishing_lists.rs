#![allow(clippy::unwrap_used, reason = "test code asserts by panicking")]

//! The committed list file and the snapshot the app bundles must say the same thing.

use std::path::PathBuf;

use vigil_api::phishing_import::parse;

fn workspace_file(relative: &str) -> Vec<u8> {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    std::fs::read(root.join(relative)).unwrap()
}

#[test]
fn the_committed_file_is_valid_and_not_empty() {
    let lists = parse(&workspace_file("crates/api/data/phishing-domains.txt")).unwrap();
    assert!(!lists.block.is_empty());
    assert!(!lists.allow.is_empty());
}

#[test]
fn the_apps_snapshot_is_made_from_the_committed_file() {
    let lists = parse(&workspace_file("crates/api/data/phishing-domains.txt")).unwrap();
    let bundled = workspace_file("apps/mobile/src/walletconnect/phishingSnapshot.json");
    assert_eq!(
        String::from_utf8(bundled).unwrap(),
        lists.snapshot_json(),
        "regenerate it with `vigil-api phishing snapshot`"
    );
}
