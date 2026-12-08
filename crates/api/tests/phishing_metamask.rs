#![allow(clippy::unwrap_used, reason = "test code asserts by panicking")]

//! The MetaMask list import against a small file in the list's own shape. No network.

use sha2::{Digest as _, Sha256};
use vigil_api::phishing_import::parse;
use vigil_api::phishing_metamask::{MetamaskError, Pin, entries};

const FIXTURE: &[u8] = include_bytes!("fixtures/metamask-config.json");

fn pin_for(bytes: &[u8]) -> Pin {
    let sha: String = Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    Pin::from_json(&format!(
        r#"{{"repository":"MetaMask/eth-phishing-detect","commit":"{}","path":"src/config.json","sha256":"{sha}"}}"#,
        "a".repeat(40)
    ))
    .unwrap()
}

#[test]
fn the_committed_pin_is_valid_and_names_a_commit_url_over_https() {
    let pin = Pin::committed().unwrap();
    let url = pin.url();
    assert!(
        url.starts_with("https://raw.githubusercontent.com/MetaMask/eth-phishing-detect/")
            && url.ends_with("/src/config.json")
    );
}

#[test]
fn pins_that_could_change_the_url_or_the_hash_are_refused() {
    let with = |field: &str, value: &str| {
        let mut doc = serde_json::json!({
            "repository": "MetaMask/eth-phishing-detect",
            "commit": "a".repeat(40),
            "path": "src/config.json",
            "sha256": "b".repeat(64),
        });
        doc[field] = value.into();
        Pin::from_json(&doc.to_string())
    };
    assert!(with("commit", &"a".repeat(40)).is_ok());
    for (field, value) in [
        ("commit", "main"),
        ("commit", &"A".repeat(40)),
        ("sha256", &"b".repeat(63)),
        ("path", "../config.json"),
        ("path", "src//config.json"),
        ("repository", "MetaMask/eth-phishing-detect/x"),
        ("repository", "evil.example@x/y"),
    ] {
        assert_eq!(with(field, value), Err(MetamaskError::BadPin), "{value}");
    }
}

#[test]
fn a_file_that_differs_by_one_byte_from_the_pin_is_refused() {
    let pin = pin_for(FIXTURE);
    assert_eq!(pin.check(FIXTURE), Ok(()));
    let mut altered = FIXTURE.to_vec();
    altered.push(b' ');
    assert_eq!(pin.check(&altered), Err(MetamaskError::HashMismatch));
    assert_eq!(pin.check(b""), Err(MetamaskError::HashMismatch));
}

#[test]
fn the_lists_map_blacklist_to_block_and_whitelist_to_allow() {
    let parsed = entries(FIXTURE).unwrap();
    // Lowercased, deduplicated, valid names only; the entry that is also whitelisted is not
    // blocked; fuzzylist and tolerance are not read.
    assert_eq!(
        parsed.block,
        [
            "old-claim.example",
            "mixed-case.example",
            "dup.example",
            "wallet-verify.example",
            "xn--80ak6aa92e.com",
            "new-drop.example"
        ]
    );
    assert_eq!(
        parsed.allow,
        ["metamask.tools", "opensea.pro", "app.uniswap.org"]
    );
    assert_eq!(parsed.skipped, 2);
}

#[test]
fn a_file_of_another_shape_is_malformed() {
    for bad in [&b"[]"[..], b"{}", br#"{"blacklist":[1],"whitelist":[]}"#] {
        assert_eq!(entries(bad), Err(MetamaskError::Malformed));
    }
}

#[test]
fn the_database_lists_keep_the_reviewed_allow_entries_and_let_allow_win() {
    let reviewed = vec!["safe.global".to_owned(), "wallet-verify.example".to_owned()];
    let lists = entries(FIXTURE)
        .unwrap()
        .into_lists(&reviewed, 1_800_000_000);
    assert_eq!(lists.updated_at, 1_800_000_000);
    assert!(lists.allow.contains(&"safe.global".to_owned()));
    assert!(!lists.block.contains(&"wallet-verify.example".to_owned()));
    assert!(lists.block.contains(&"new-drop.example".to_owned()));
}

#[test]
fn the_reduced_file_is_a_valid_reviewed_file_with_the_newest_blocks_and_every_allow() {
    let text =
        entries(FIXTURE)
            .unwrap()
            .reduced_file(&["safe.global".to_owned()], 2, 1_796_688_000);
    let lists = parse(text.as_bytes()).unwrap();
    assert_eq!(lists.block, ["new-drop.example", "xn--80ak6aa92e.com"]);
    assert_eq!(
        lists.allow,
        [
            "app.uniswap.org",
            "metamask.tools",
            "opensea.pro",
            "safe.global"
        ]
    );
}
