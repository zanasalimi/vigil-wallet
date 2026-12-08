//! The reviewed phishing lists as a file in the repository, and what is made of it: rows for
//! `/v1/phishing-domains` and the snapshot the app bundles.
//!
//! The server never fetches a list from a third party. A person reviews the file, commits
//! it, and `vigil-api phishing import` loads exactly that. The format is one directive per
//! line, so a diff of the file is a diff of the lists:
//!
//! ```text
//! # comments and blank lines are ignored
//! updated 2026-12-08T09:40:00Z
//! block lookalike.example
//! allow trusted.example
//! ```

use std::collections::BTreeSet;

use crate::time;

/// A reviewed list is a few thousand lines at most; a larger file is not one.
pub const MAX_FILE_BYTES: usize = 1024 * 1024;
const MAX_DOMAIN_LEN: usize = 253;
const MAX_LABEL_LEN: usize = 63;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum ImportError {
    #[error("the file is too large or not UTF-8")]
    Unreadable,
    #[error("line {0} is not `updated`, `block` or `allow` with one value")]
    BadLine(usize),
    #[error("line {0} holds a domain the contract does not allow")]
    BadDomain(usize),
    #[error("line {0} repeats a domain of the same list")]
    Duplicate(usize),
    #[error("line {0} names a domain that is on both lists")]
    OnBothLists(usize),
    #[error("the file needs exactly one `updated` line with a UTC timestamp")]
    BadUpdated,
}

/// A parsed file: both lists in sorted order, and when a reviewer last vouched for them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Lists {
    /// Unix seconds.
    pub updated_at: u64,
    pub block: Vec<String>,
    pub allow: Vec<String>,
}

/// Parses a list file.
///
/// # Errors
///
/// The first thing wrong with the file, by line number. Nothing is partly accepted.
pub fn parse(bytes: &[u8]) -> Result<Lists, ImportError> {
    if bytes.len() > MAX_FILE_BYTES {
        return Err(ImportError::Unreadable);
    }
    let text = std::str::from_utf8(bytes).map_err(|_| ImportError::Unreadable)?;
    let mut updated_at = None;
    let mut block = BTreeSet::new();
    let mut allow = BTreeSet::new();
    for (index, line) in text.lines().enumerate() {
        let number = index + 1;
        let line = line.trim_end_matches('\r');
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut words = line.split(' ');
        let (Some(directive), Some(value), None) = (words.next(), words.next(), words.next())
        else {
            return Err(ImportError::BadLine(number));
        };
        match directive {
            "updated" => {
                let parsed = time::parse_rfc3339(value).ok_or(ImportError::BadUpdated)?;
                if updated_at.replace(parsed).is_some() {
                    return Err(ImportError::BadUpdated);
                }
            }
            "block" | "allow" => {
                if !is_domain(value) {
                    return Err(ImportError::BadDomain(number));
                }
                let (own, other) = if directive == "block" {
                    (&mut block, &allow)
                } else {
                    (&mut allow, &block)
                };
                if other.contains(value) {
                    return Err(ImportError::OnBothLists(number));
                }
                if !own.insert(value.to_owned()) {
                    return Err(ImportError::Duplicate(number));
                }
            }
            _ => return Err(ImportError::BadLine(number)),
        }
    }
    Ok(Lists {
        updated_at: updated_at.ok_or(ImportError::BadUpdated)?,
        block: block.into_iter().collect(),
        allow: allow.into_iter().collect(),
    })
}

/// The contract's entry format, tightened the way the app's own check is: lowercase ASCII
/// labels (IDNs as A-labels) of letters, digits and inner hyphens, at least two of them, no
/// trailing dot and no wildcard.
pub(crate) fn is_domain(text: &str) -> bool {
    text.len() <= MAX_DOMAIN_LEN
        && text.split('.').count() >= 2
        && text.split('.').all(|label| {
            (1..=MAX_LABEL_LEN).contains(&label.len())
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
}

impl Lists {
    /// The JSON the app bundles as its starting snapshot, in the shape its list loader reads.
    ///
    /// The cursor is `"0"`, which the server reads as "from the start", so the first refresh
    /// after install brings every change since the file was cut, whichever database the
    /// backend runs on.
    #[must_use]
    pub fn snapshot_json(&self) -> String {
        let quoted = |domains: &[String]| {
            domains
                .iter()
                .map(|domain| format!("    \"{domain}\""))
                .collect::<Vec<_>>()
                .join(",\n")
        };
        let array = |domains: &[String]| {
            if domains.is_empty() {
                "[]".to_owned()
            } else {
                format!("[\n{}\n  ]", quoted(domains))
            }
        };
        format!(
            "{{\n  \"block\": {},\n  \"allow\": {},\n  \"cursor\": \"0\",\n  \"sourceUpdatedAt\": {}\n}}\n",
            array(&self.block),
            array(&self.allow),
            self.updated_at
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FILE: &str = "# curated\nupdated 2026-12-08T09:40:00Z\n\nblock b.example\nblock a.example\nallow ok.example\n";

    #[test]
    fn a_file_parses_into_sorted_lists_and_a_timestamp() {
        let lists = parse(FILE.as_bytes()).unwrap();
        assert_eq!(lists.updated_at, 1_796_722_800);
        assert_eq!(lists.block, ["a.example", "b.example"]);
        assert_eq!(lists.allow, ["ok.example"]);
        assert_eq!(parse(FILE.replace('\n', "\r\n").as_bytes()).unwrap(), lists);
    }

    #[test]
    fn every_kind_of_bad_line_is_refused_by_number() {
        let with = |line: &str| format!("updated 2026-12-08T09:40:00Z\n{line}\n");
        for (line, expected) in [
            ("block", ImportError::BadLine(2)),
            ("block a.example extra", ImportError::BadLine(2)),
            ("block  a.example", ImportError::BadLine(2)),
            ("deny a.example", ImportError::BadLine(2)),
            ("block A.example", ImportError::BadDomain(2)),
            ("block a.example.", ImportError::BadDomain(2)),
            ("block *.example", ImportError::BadDomain(2)),
            ("block example", ImportError::BadDomain(2)),
            ("block a..example", ImportError::BadDomain(2)),
            ("block -a.example", ImportError::BadDomain(2)),
            ("block a-.example", ImportError::BadDomain(2)),
            ("block ex\u{e4}mple.com", ImportError::BadDomain(2)),
            ("block a_b.example", ImportError::BadDomain(2)),
        ] {
            assert_eq!(parse(with(line).as_bytes()), Err(expected), "{line}");
        }
        let long_label = format!("block {}.example", "a".repeat(64));
        assert_eq!(
            parse(with(&long_label).as_bytes()),
            Err(ImportError::BadDomain(2))
        );
        let long_name = format!("block {}.example", vec!["a".repeat(60); 5].join("."));
        assert_eq!(
            parse(with(&long_name).as_bytes()),
            Err(ImportError::BadDomain(2))
        );
    }

    #[test]
    fn duplicates_and_overlaps_are_refused() {
        let head = "updated 2026-12-08T09:40:00Z\n";
        assert_eq!(
            parse(format!("{head}block a.example\nblock a.example\n").as_bytes()),
            Err(ImportError::Duplicate(3))
        );
        assert_eq!(
            parse(format!("{head}block a.example\nallow a.example\n").as_bytes()),
            Err(ImportError::OnBothLists(3))
        );
        assert_eq!(
            parse(format!("{head}allow a.example\nblock a.example\n").as_bytes()),
            Err(ImportError::OnBothLists(3))
        );
    }

    #[test]
    fn the_timestamp_is_required_once_and_must_be_exact() {
        for text in [
            "block a.example\n",
            "updated 2026-12-08\nblock a.example\n",
            "updated 2026-12-08T09:40:00Z\nupdated 2026-12-08T09:40:00Z\n",
            "updated 2026-13-08T09:40:00Z\n",
        ] {
            assert_eq!(
                parse(text.as_bytes()),
                Err(ImportError::BadUpdated),
                "{text}"
            );
        }
    }

    #[test]
    fn oversized_or_non_utf8_files_are_unreadable() {
        assert_eq!(parse(&[0xff, 0xfe]), Err(ImportError::Unreadable));
        assert_eq!(
            parse(&vec![b'#'; MAX_FILE_BYTES + 1]),
            Err(ImportError::Unreadable)
        );
    }

    #[test]
    fn the_snapshot_is_the_shape_the_app_reads() {
        let lists = parse(FILE.as_bytes()).unwrap();
        let json: serde_json::Value = serde_json::from_str(&lists.snapshot_json()).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "block": ["a.example", "b.example"],
                "allow": ["ok.example"],
                "cursor": "0",
                "sourceUpdatedAt": lists.updated_at,
            })
        );
        let empty = parse(b"updated 2026-12-08T09:40:00Z\n").unwrap();
        assert!(empty.snapshot_json().contains("\"block\": []"));
    }
}
