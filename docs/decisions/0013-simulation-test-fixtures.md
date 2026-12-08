# 0013. Simulation test fixtures

- Status: Accepted
- Date: 2026-12-08

## Context

Simulation and attack tests need real contract state (tokens, Permit2, Safe, routers) at a
known block. Tests that fork a live RPC are slow, flaky, rate-limited and change their answer
when the chain moves. Tests must be deterministic and run without network access.

## Decision

Two fixture kinds, both committed and both produced by an explicit recording command that
never runs in CI.

**Recorded state fixtures** (unit and property tests of `simulator`, `risk` and decoders):

- `just record-fixture <name>` runs the transaction in `revm` against an RPC-backed fork
  database, collects every account, code hash, storage slot and block-hash lookup it touched,
  and writes `crates/simulator/tests/fixtures/<name>.json`.
- Metadata in the file: chain ID, block number, block environment (number, timestamp,
  basefee, prevrandao, coinbase, gas limit), the transaction, recorder version and recording
  date. No RPC URL or key is written.
- Tests load the state into `CacheDB<EmptyDB>`. Any access outside the recorded set is an
  error, so an incomplete fixture fails loudly instead of reading zeros.
- JSON with sorted keys and hex values, so diffs are reviewable. Fixtures larger than 1 MB
  need a reason in the PR.

**Anvil forks** (integration and attack scenarios that submit transactions, mine blocks or
exercise the watcher):

- Anvil, pinned to a Foundry release in CI, starts from a committed state dump
  (`--load-state`), never from a live `--fork-url`.
- Dumps are produced by the same recording workflow and stored under
  `crates/<crate>/tests/anvil/`.
- Attack scenarios deploy their actors on the dump at test start, with fixed keys from the
  well-known public test mnemonic.

Fixture mode for the self-hosted demo reuses the recorded fixtures; it does not need a
separate format.

## Consequences

- Tests are fast, offline and deterministic.
- Fixtures go stale as protocols upgrade. Re-recording is deliberate, reviewed and shows up as
  a diff.
- A behaviour that depends on state outside the recorded set cannot be tested until the
  fixture is re-recorded with it.

## Alternatives considered

- **Live fork tests in CI:** flaky, slow and require RPC keys in CI.
- **Hand-written mock state:** misses the real behaviour of deployed contracts, which is what
  the attack tests exist to check.
- **Only Anvil for everything:** heavier per test and needs a process per test run.
