# Architecture decision records

Each record states one decision, why it was made and what it costs. Records are not edited
after acceptance except to change their status; a changed decision gets a new record that
supersedes the old one.

| No. | Decision | Status |
| --- | --- | --- |
| [0001](0001-stack-and-monorepo.md) | Stack and monorepo | Accepted |
| [0002](0002-crate-split-and-ffi-unsafe-policy.md) | Crate split and FFI unsafe policy | Accepted |
| [0003](0003-signing-boundary.md) | Signing boundary | Accepted, amended by 0019 |
| [0004](0004-key-storage-and-persona-partitioning.md) | Key storage, persona partitioning and duress | Accepted, amended by 0018 |
| [0005](0005-anonymous-request-protection.md) | Anonymous request protection | Accepted |
| [0006](0006-signed-responses-and-server-key-trust.md) | Signed responses, key pinning, rotation and self-host trust | Accepted |
| [0007](0007-database-migrations.md) | Database migration ownership | Accepted |
| [0008](0008-logging-and-crash-policy.md) | Logging and crash policy | Accepted |
| [0009](0009-dependency-policy.md) | Dependency policy | Accepted |
| [0010](0010-e2e-testing-without-a-mac.md) | End-to-end testing without a Mac | Accepted, amended by 0020 and 0032 |
| [0011](0011-push-notification-provider.md) | Push notification provider and broadcast wake | Accepted |
| [0012](0012-rpc-providers-and-privacy.md) | RPC providers and privacy | Accepted, amended by 0020 and 0032 |
| [0013](0013-simulation-test-fixtures.md) | Simulation test fixtures | Accepted |
| [0014](0014-backup-format.md) | Encrypted backup format | Accepted |
| [0015](0015-blind-backend.md) | Blind backend: global flags, local matching | Accepted |
| [0016](0016-price-data.md) | Price data | Accepted |
| [0017](0017-vault-architecture.md) | Vault architecture and guardian-only cancel | Accepted |
| [0018](0018-shared-flag-cache-and-install-mode.md) | Shared flag cache and install mode | Accepted, install mode superseded by 0022 |
| [0019](0019-per-address-risk-verdicts-and-local-intent.md) | Per-address risk verdicts and the local intent check | Accepted |
| [0020](0020-ci-coverage-and-backend-without-provider-keys.md) | What CI runs and the backend without provider keys | Accepted |
| [0021](0021-two-phone-pairing-and-frames.md) | Two-phone pairing, signed frames and the 2-of-2 release | Accepted |
| [0022](0022-guardian-as-a-role.md) | Guardian as a role, with its own recovery words | Proposed |
| [0023](0023-pairing-book-and-vault-slots.md) | Pairing book in the core and twelve vault slots | Proposed |
| [0024](0024-protection-status.md) | One protection status | Proposed |
| [0025](0025-device-integrity-warning.md) | Device integrity warning | Proposed |
| [0026](0026-app-lock-and-privacy-cover.md) | App lock and privacy cover | Proposed |
| [0027](0027-native-tokens-and-copy-from-one-source.md) | Native tokens and copy generated from one source | Proposed |
| [0028](0028-password-unlock.md) | Password unlock, native entry and the second password | Proposed |
| [0029](0029-multiple-wallets.md) | Several wallets per persona in a fixed-size list | Proposed |
| [0030](0030-move-vault-ownership-to-a-new-phone.md) | Moving vault ownership to a new phone | Proposed |
| [0031](0031-envelope-encryption-for-stored-blobs.md) | Envelope encryption for stored blobs | Accepted |
| [0032](0032-approval-history-from-explorer-indexes.md) | Approval history from block-explorer log indexes | Accepted |

Format: Status, Context, Decision, Consequences, Alternatives considered. New records take the
next number and a short kebab-case title.
