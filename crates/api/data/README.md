# Phishing lists

`phishing-domains.txt` is the only source of `/v1/phishing-domains`. Format and rules are in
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
