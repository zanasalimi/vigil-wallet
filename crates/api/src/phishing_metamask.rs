//! The MetaMask `eth-phishing-detect` list, pinned to one commit and one SHA-256.
//!
//! Nothing is trusted from the network beyond the pin: the file is fetched from the pinned
//! commit, its hash is compared with the committed one before it is parsed, and a mismatch
//! refuses the whole import. Moving to a newer list is a reviewed change to
//! `data/metamask-source.json`.
//!
//! Only `blacklist` (block) and `whitelist` (allow) are used. The `fuzzylist` and `tolerance`
//! fields drive lookalike matching by edit distance, which Vigil's exact-or-parent domain
//! matching does not do, so they are ignored rather than half applied.

use std::collections::BTreeSet;
use std::time::Duration;

use alloy_transport_http::reqwest::{Client, redirect};
use serde::Deserialize;
use sha2::{Digest as _, Sha256};
use vigil_watcher::error::SourceError;
use vigil_watcher::provider::{RetryPolicy, with_retry};

use crate::phishing_import::{Lists, is_domain};

const MANIFEST: &str = include_str!("../data/metamask-source.json");
const HOST: &str = "https://raw.githubusercontent.com";
/// The pinned file is about 3.6 MB; a response past this is not it.
const MAX_BYTES: usize = 16 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum MetamaskError {
    #[error("the pin is not valid")]
    BadPin,
    #[error("the list could not be fetched")]
    Fetch,
    #[error("the fetched list does not match the pinned hash")]
    HashMismatch,
    #[error("the fetched list is not in the expected shape")]
    Malformed,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Pin {
    repository: String,
    commit: String,
    path: String,
    sha256: String,
}

impl Pin {
    /// The committed pin.
    ///
    /// # Errors
    ///
    /// `BadPin` if the manifest is malformed, which a test rules out for the committed one.
    pub fn committed() -> Result<Self, MetamaskError> {
        Self::from_json(MANIFEST)
    }

    /// # Errors
    ///
    /// `BadPin` unless every field has the shape that makes the URL and the hash unambiguous.
    pub fn from_json(json: &str) -> Result<Self, MetamaskError> {
        let pin: Self = serde_json::from_str(json).map_err(|_| MetamaskError::BadPin)?;
        let hex = |text: &str, len: usize| {
            text.len() == len && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        };
        let name = |text: &str| {
            !text.is_empty()
                && text != "."
                && text != ".."
                && text
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
        };
        let repository_ok = pin
            .repository
            .split_once('/')
            .is_some_and(|(owner, repo)| name(owner) && name(repo));
        let path_ok = pin.path.split('/').all(name);
        if repository_ok && path_ok && hex(&pin.commit, 40) && hex(&pin.sha256, 64) {
            Ok(pin)
        } else {
            Err(MetamaskError::BadPin)
        }
    }

    /// The commit's own URL, so a later push to the repository cannot change what is fetched.
    #[must_use]
    pub fn url(&self) -> String {
        format!("{HOST}/{}/{}/{}", self.repository, self.commit, self.path)
    }

    /// Fetches the pinned file and checks it against the pinned hash.
    ///
    /// # Errors
    ///
    /// `Fetch` when it cannot be read within the limits, `HashMismatch` when it differs from
    /// the pin.
    pub async fn fetch(&self) -> Result<Vec<u8>, MetamaskError> {
        self.fetch_from(&self.url()).await
    }

    async fn fetch_from(&self, url: &str) -> Result<Vec<u8>, MetamaskError> {
        let policy = RetryPolicy {
            attempts: 3,
            base_delay: Duration::from_secs(1),
            call_timeout: Duration::from_secs(60),
        };
        let client = Client::builder()
            .redirect(redirect::Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .timeout(policy.call_timeout)
            .build()
            .map_err(|_| MetamaskError::Fetch)?;
        let bytes = with_retry(policy, || async {
            let mut response = client
                .get(url)
                .send()
                .await
                .map_err(|_| SourceError::Transport)?;
            if !response.status().is_success() {
                return Err(SourceError::Transport);
            }
            let mut body = Vec::new();
            while let Some(chunk) = response.chunk().await.map_err(|_| SourceError::Transport)? {
                if body.len() + chunk.len() > MAX_BYTES {
                    return Err(SourceError::Malformed);
                }
                body.extend_from_slice(&chunk);
            }
            Ok(body)
        })
        .await
        .map_err(|_| MetamaskError::Fetch)?;
        self.check(&bytes)?;
        Ok(bytes)
    }

    /// # Errors
    ///
    /// `HashMismatch` unless `bytes` hash to the pinned value.
    pub fn check(&self, bytes: &[u8]) -> Result<(), MetamaskError> {
        let digest: String = Sha256::digest(bytes)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        if digest == self.sha256 {
            Ok(())
        } else {
            Err(MetamaskError::HashMismatch)
        }
    }
}

#[derive(Deserialize)]
struct Config {
    blacklist: Vec<String>,
    whitelist: Vec<String>,
}

/// Domains taken from the list, in its own order (newest entries last).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entries {
    pub block: Vec<String>,
    pub allow: Vec<String>,
    /// Entries that are not valid domains under Vigil's format, such as ones with underscores.
    pub skipped: usize,
}

/// Reads a file already checked against the pin.
///
/// Names are lowercased and must then pass the same domain check as the reviewed file;
/// others are skipped and counted. A name on both lists is allowed, never blocked.
///
/// # Errors
///
/// `Malformed` when the file is not the expected JSON.
pub fn entries(bytes: &[u8]) -> Result<Entries, MetamaskError> {
    let config: Config = serde_json::from_slice(bytes).map_err(|_| MetamaskError::Malformed)?;
    let mut skipped = 0;
    let mut clean = |names: Vec<String>| -> Vec<String> {
        let mut seen = BTreeSet::new();
        let mut out = Vec::new();
        for name in names {
            let name = name.to_ascii_lowercase();
            if !is_domain(&name) {
                skipped += 1;
            } else if seen.insert(name.clone()) {
                out.push(name);
            }
        }
        out
    };
    let allow = clean(config.whitelist);
    let allowed: BTreeSet<&String> = allow.iter().collect();
    let block = clean(config.blacklist)
        .into_iter()
        .filter(|name| !allowed.contains(name))
        .collect();
    Ok(Entries {
        block,
        allow,
        skipped,
    })
}

impl Entries {
    /// Both lists for the database: the list's own entries plus the reviewed file's allow
    /// entries, which stay allowed whatever the list says.
    #[must_use]
    pub fn into_lists(self, reviewed_allow: &[String], updated_at: u64) -> Lists {
        let allow: BTreeSet<String> = self
            .allow
            .into_iter()
            .chain(reviewed_allow.iter().cloned())
            .collect();
        let block: BTreeSet<String> = self
            .block
            .into_iter()
            .filter(|name| !allow.contains(name))
            .collect();
        Lists {
            updated_at,
            block: block.into_iter().collect(),
            allow: allow.into_iter().collect(),
        }
    }

    /// The reviewed file the app snapshot is cut from: every allow entry and the `limit`
    /// newest block entries, which keeps the bundle small. The full list reaches the app
    /// through the sync endpoint.
    #[must_use]
    pub fn reduced_file(&self, reviewed_allow: &[String], limit: usize, now: u64) -> String {
        let allow: BTreeSet<&String> = self.allow.iter().chain(reviewed_allow).collect();
        let newest = self.block.len().saturating_sub(limit);
        let mut out = String::from(REDUCED_HEADER);
        out.push_str(&format!(
            "updated {}

",
            crate::time::rfc3339(now)
        ));
        for name in self
            .block
            .iter()
            .skip(newest)
            .filter(|n| !allow.contains(n))
        {
            out.push_str(&format!("block {name}\n"));
        }
        out.push('\n');
        for name in allow {
            out.push_str(&format!("allow {name}\n"));
        }
        out
    }
}

const REDUCED_HEADER: &str = "\
# Phishing domain lists bundled in the app as its starting snapshot.
#
# Block entries are the newest entries of MetaMask's eth-phishing-detect list, used under the
# DON'T BE A DICK PUBLIC LICENSE 1.2 (see README.md beside this file). The full list, pinned in
# metamask-source.json, reaches the server with `vigil-api phishing import-metamask` and the
# app through /v1/phishing-domains. Regenerate this file with
# `vigil-api phishing reduced-metamask <this file> <count>`, then the snapshot with
# `vigil-api phishing snapshot`.
#
# `updated` is when the pinned list was last cut down to this file. The app treats lists older
# than seven days as stale, so it moves only with a review.
# An allow entry wins over a block entry on the same name or on a parent of it.
";
