# 0020. What CI runs and how the backend behaves without provider keys

- Status: Accepted
- Date: 2026-12-09
- Amends: [0010](0010-e2e-testing-without-a-mac.md), [0012](0012-rpc-providers-and-privacy.md)

## Context

Two records describe behaviour the repository does not have.

The end-to-end record says Android flows run in CI on every pull request, and iOS flows on
`main` and nightly. A KVM emulator job was never added, and the iOS workflow has no schedule.
Workflow files and local tooling are what exist: `ci.yml` runs `just check`, and `ios.yml` runs
on `main` and on pull requests that touch the app or the crates.

The provider record says that with no `ALCHEMY_API_KEY` the backend runs in fixture mode on
recorded data, so Compose works without an account. Only the watcher has a fixture mode. The
API has no replay path: without a key it uses a chain source that answers every call as
unavailable.

## Decision

- **Android E2E** runs locally against an emulator with `just e2e`. CI does not run it on pull
  requests. Adding an emulator job is still the plan, and until it exists nothing may claim
  that CI covers these flows.
- **iOS E2E** runs on `main`, on manual dispatch and on pull requests that touch the app or the
  crates. There is no nightly run.
- **CI on every pull request** is `just check`: formatting, lint, type checks, tests, the
  release gate, the query data check and the dependency audits.
- **The API without `ALCHEMY_API_KEY`** starts, logs that simulation and approvals are
  unavailable and answers those endpoints, and vault watching, as `unavailable`. Without
  `COINGECKO_API_KEY` it answers prices the same way. The app treats these answers like an
  unreachable server, so signing gets harder and the reason is shown.
- **The watcher** is the only component with a fixture mode. It replays recorded chain data when
  no key is set. The recorded fixtures stay test data for the crates; the API does not read
  them.

The rest of both records stands.

## Consequences

- Android regressions are caught by whoever runs the flows locally, not by the pull request.
- A self-hoster without a provider account gets a running backend that cannot simulate. That is
  the safe direction, and the documentation says so instead of promising a demo.
- A replay mode for the API would be a new decision, with its own record.

## Alternatives considered

- **Add the Android CI job now:** worth doing, but it is a separate change with its own cost in
  runner minutes and flakiness; the record should be true meanwhile.
- **Give the API a fixture chain source:** it would let Compose demo simulation, but it adds a
  code path next to the real one that must never be reachable in a hosted deployment.
