# Phishing lists

`phishing-domains.txt` and the pinned MetaMask list are the sources of `/v1/phishing-domains`. Format and rules are in
`src/phishing_import.rs`.

Load it into a database (`DATABASE_URL` as for `vigil-api migrate`):

```
vigil-api phishing import crates/api/data/phishing-domains.txt
```

Importing twice changes nothing; removing a line removes the domain, and the removal reaches
clients as a change after their cursor.

The app starts from a snapshot of the same file. Regenerate it after every edit:

```
vigil-api phishing snapshot crates/api/data/phishing-domains.txt > apps/mobile/src/walletconnect/phishingSnapshot.json
```

A test fails when the two disagree.

## MetaMask list

The block entries come from MetaMask's
[eth-phishing-detect](https://github.com/MetaMask/eth-phishing-detect) list (`src/config.json`),
used under the DON'T BE A DICK PUBLIC LICENSE, version 1.2. Copyright (C) 2018 kumavis.

`metamask-source.json` pins the list to one commit and the SHA-256 of the file. The full list is
not committed:

```
vigil-api phishing import-metamask crates/api/data/phishing-domains.txt
```

fetches the pinned commit over HTTPS, refuses it unless the hash matches, and loads its
`blacklist` as block entries and its `whitelist` as allow entries, together with the allow
entries of the reviewed file. Names are lowercased; those that are not valid domains under the
format in `src/phishing_import.rs` (for example with underscores) are skipped. `fuzzylist` and
`tolerance` are not used, because they drive edit-distance matching and Vigil matches a name or
a parent of it exactly.

`phishing-domains.txt` holds the allow entries and the 9,000 newest block entries of the pinned
list, which keeps the app's bundled snapshot under 300 KB. The rest reaches the app through
`/v1/phishing-domains`. To move to a newer list, change `metamask-source.json` after reviewing
it, then regenerate both files:

```
vigil-api phishing reduced-metamask crates/api/data/phishing-domains.txt 9000 > reduced.txt
mv reduced.txt crates/api/data/phishing-domains.txt
vigil-api phishing snapshot crates/api/data/phishing-domains.txt > apps/mobile/src/walletconnect/phishingSnapshot.json
```

Names that trip the repository's content checks are removed from `phishing-domains.txt` by
hand after regenerating it. They are still in the full list, so the server and, through sync,
the app have them.

# Hacked contracts

`hacked-contracts.json` is the reviewed list of contracts known to be malicious. The watcher
publishes a red `hacked_list` flag for each entry.
Format and rules are in `crates/watcher/src/hacked.rs`: a version, and entries with a chain,
an address and an `id` of at most 64 characters of `[a-z0-9-]` that the flag carries as its
`reference`. A test validates the committed file on every run, and a file that fails validation
adds nothing at start, so the flags already published stay.

The committed list is empty: no contract has been reviewed for it yet.

The watcher reads the file named by `hacked_list_path` in its configuration. The production
configuration is `crates/watcher/config/watcher.json`, which also holds the burst thresholds and
the confirmations and block time of each chain. There is no default, so point
`VIGIL_WATCHER_CONFIG` at it. Set
`EXPO_ACCESS_TOKEN` when the push project requires an access token.
