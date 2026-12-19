#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "test code asserts by panicking"
)]

//! Every exported function that can fail runs inside the one panic guard, so a bug reaches the
//! app as a typed `Internal` error and never as an unwind through the boundary. The check reads
//! the sources, because an export added without the guard is exactly the mistake to catch.

use std::fs;
use std::path::{Path, PathBuf};

/// Exports that return a plain value and cannot fail: they read constants or run a pure
/// function over a fixed table.
const INFALLIBLE: &[&str] = &[
    "dev_fixtures",
    "max_risk_subjects",
    "contract_name",
    "bip39_words",
    "passphrase_strength",
    "normalise_password",
    "attempt_state_new",
    "attempt_begin",
    "attempt_wait_secs",
    "attempt_password_unlocked",
    "attempt_biometric_result",
    "attempt_failures",
    "password_required",
    "max_owned_vaults",
    "max_guarded_vaults",
    "vault_slots",
    "book_empty",
    "max_wallets",
    "pad_wallet_address",
];

fn sources(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            sources(&path, out);
        } else if path.extension().is_some_and(|e| e == "rs") {
            out.push(path);
        }
    }
}

struct Export {
    name: String,
    returns_result: bool,
    guarded: bool,
}

/// The free functions marked `#[uniffi::export]`, with whether they return a `Result` and
/// whether their body goes through `guarded`. Methods inside `impl` blocks are not read here.
fn exports(text: &str) -> Vec<Export> {
    let mut found = Vec::new();
    let mut rest = text;
    while let Some(at) = rest.find("#[uniffi::export]\n") {
        rest = &rest[at + "#[uniffi::export]\n".len()..];
        let Some(start) = rest.find("fn ") else {
            break;
        };
        let head = &rest[..start];
        // Anything between the marker and the keyword means this is not a plain function but an
        // `impl` block, whose methods are guarded where they are written.
        if head.contains('\n') || head.contains("impl") || head.contains("trait") {
            continue;
        }
        let after = &rest[start + 3..];
        let name: String = after
            .chars()
            .take_while(|c| c.is_alphanumeric() || *c == '_')
            .collect();
        let Some(open) = after.find(" {\n") else {
            continue;
        };
        let signature = &after[..open];
        let body_end = after[open..]
            .find("\n}\n")
            .map_or(after.len(), |e| open + e);
        let body = &after[open..body_end];
        found.push(Export {
            name,
            returns_result: signature.contains("Result<"),
            guarded: body.contains("guarded("),
        });
    }
    found
}

#[test]
fn every_export_that_can_fail_runs_inside_the_panic_guard() {
    let mut files = Vec::new();
    sources(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
        &mut files,
    );
    let mut all = Vec::new();
    for file in &files {
        let text = fs::read_to_string(file).unwrap().replace("\r\n", "\n");
        all.extend(exports(&text));
    }
    assert!(all.len() >= 20, "found only {} exports", all.len());

    let unguarded: Vec<&str> = all
        .iter()
        .filter(|e| e.returns_result && !e.guarded)
        .map(|e| e.name.as_str())
        .collect();
    assert!(unguarded.is_empty(), "outside the guard: {unguarded:?}");

    let unlisted: Vec<&str> = all
        .iter()
        .filter(|e| !e.returns_result && !INFALLIBLE.contains(&e.name.as_str()))
        .map(|e| e.name.as_str())
        .collect();
    assert!(
        unlisted.is_empty(),
        "exports that cannot report a failure: {unlisted:?}"
    );
}
