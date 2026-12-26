# AGENTS.md

Working agreement for everyone who changes this repository, human or automated.
If a rule here conflicts with a habit, the rule wins. If a rule is wrong, change it in a PR.

Vigil is a self-custody EVM wallet for iOS and Android. It handles private keys and
signs transactions that move real value, so correctness and security outrank speed,
scope and convenience in every trade-off.

## Repository layout

```
apps/mobile/        Expo app (Expo Router, TypeScript, Reanimated, Skia)
crates/api/         Axum HTTP API
crates/watcher/     Approval and contract monitoring
crates/simulator/   Transaction simulation on revm
crates/risk/        Risk engine and intent check
crates/core/        Shared core: decoders, key derivation, signing, response checks
crates/core-ffi/    Thin uniffi layer exposing core to the app
crates/pads/        Test-network command that deploys and hands over the pad vaults
fuzz/               cargo-fuzz targets for the decoders
fixtures/           Shared test data, including the attack scenario cases
docker/             Postgres and Redis configuration and the sqlx query check script
contracts/          Solidity canceller module for vaults (Foundry)
docs/decisions/     Architecture decision records (ADRs)
design-system/      Brand, tokens, components and motion guidelines
```

## Non-negotiable invariants

These are enforced in review. A change that weakens one is rejected regardless of what else it fixes.

1. **Private keys and seed phrases never leave the device.** They are not logged, not sent to the
   backend, not written to plain storage, not kept in JS memory longer than the signing call needs.
2. **The backend cannot move funds.** It simulates, scores risk and sends alerts. A fully
   compromised server can cause a wrong or missing alert, never a theft.
3. **Server responses that influence signing are signed** and verified in the app against a
   pinned public key. An unverifiable response is treated as unavailable, not as safe.
4. **Fail closed.** When the app is unsure (simulation failed, intent mismatch, unknown chain,
   raw `eth_sign`), signing gets harder, never easier, and the reason is shown in plain language.
5. **Money is integers.** Amounts are `U256` / `bigint` end to end and `NUMERIC` in Postgres.
   No floating point on a value path or in displayed text. Chart plot coordinates are the
   only exception.
6. **Nonce is read from the chain**, never from app state.
7. **No third-party analytics or tracking.** Logs never contain IPs, addresses, keys, seeds,
   push tokens or request bodies.
8. **Duress mode is indistinguishable** from normal mode in UI, timing, storage footprint
   and stored server-side data.
9. **What is shown is what is signed.** The transaction summary is produced by the Rust core
   from the exact bytes it signs. JavaScript never holds key material.

## Workflow

Every change goes through the same path. No step is skipped for small changes.

1. **Scope.** State the problem, the acceptance criteria and every state the change touches
   (loading, empty, error, offline, disabled, permission denied, iOS and Android).
2. **Test first.** Write a failing test that captures the behaviour or the bug.
3. **Implement** the smallest change that passes it. No speculative abstractions.
4. **Verify locally**: format, lint, typecheck, tests and audit for every package touched.
   Run the app on both platforms for UI changes.
5. **Review.** Open a pull request. Nothing reaches `main` without an approving review and green CI.
6. **Merge** with squash or rebase. `main` stays linear and always releasable.

Direct pushes to `main` are blocked. Force-pushes to shared branches are not allowed.

## Code standards

### General

- Code reads like it was written by someone who will maintain it. Names over comments.
- Comments explain *why*, never *what*. No commented-out code, no TODOs without an issue link.
- No dead code, unused exports, placeholder files or "for later" scaffolding.
- Validate every input at the trust boundary: HTTP handlers, FFI calls, deep links,
  WalletConnect requests, QR payloads, clipboard, RPC responses.
- Errors are typed and handled. Nothing is swallowed. User-facing errors say what happened
  and what to do next.
- New dependencies need a reason in the PR description. Prefer the standard library and
  what is already installed. Pin versions; lockfiles are committed.

### Rust

- `#![forbid(unsafe_code)]` in every crate except `core-ffi`, whose generated uniffi
  scaffolding needs it. `core-ffi` contains no hand-written `unsafe` and catches panics at
  the boundary.
- `cargo fmt`, `cargo clippy --all-targets --all-features -- -D warnings` clean.
- No `unwrap`, `expect` or `panic!` outside tests and provably infallible startup code.
- Errors: `thiserror` in libraries, `anyhow` only at binary edges.
- Secrets are wrapped in `secrecy` / `zeroize` types and never implement `Debug` or `Display`.
- Constant-time comparison for anything secret. Randomness comes from the operating system's CSPRNG only (`OsRng` or `getrandom`).
- Database access through `sqlx` with compile-time checked queries. No string-built SQL.
- Every external call has a timeout. Every public endpoint has a rate limit and a body size limit.

### TypeScript / React Native

- `strict` TypeScript. No `any`, no non-null assertions, no `@ts-ignore`.
- ESLint and Prettier clean. No `console.*` in committed code.
- Components are typed, accessible and complete: every variant and state defined in
  [the design system](design-system/components.md) exists and is tested.
- Styles use semantic tokens from `design-system/tokens.json`. No raw colours or sizes.
- Screens work on both platforms and respect each one's conventions: safe areas, back
  behaviour, haptics, system font scaling, dark mode, reduced motion.
- Secrets live only in Keychain / Keystore through the native signer module, wrapped by
  hardware-backed keys. Never in JS state, MMKV or AsyncStorage.
  Signing screens block screenshots and screen recording.
- Animations run on the UI thread (Reanimated worklets) and hold 60 fps on mid-range devices.
- On-chain logic uses `viem`. Addresses are checksummed and compared case-insensitively.

## Testing

A change without tests is not done. Required coverage per layer:

| Layer | What |
| --- | --- |
| Unit | Pure logic, decoders, formatters, risk rules. Property tests for parsers and math. |
| Integration | API against real Postgres and Redis in containers. Simulator against forked state. |
| Mutation | `cargo mutants` on `core`, `simulator` and `risk`; Stryker on app signing and formatting logic. Surviving mutants are fixed or justified in the PR. |
| Fuzz | `cargo fuzz` on transaction, calldata and EIP-712 decoders. |
| Attack scenarios | Drainer, malicious Permit, address poisoning, unlimited approval, intent mismatch. Each must be caught before signing. |
| UI | Component tests for every variant and state. E2E for onboarding, send, sign, revoke and vault flows on iOS and Android. |
| Accessibility | Screen reader labels, focus order, large text, contrast, no colour-only signals. |

Coverage stays above 80% on `core`, `simulator` and `risk`. Tests are deterministic: no real network,
no wall-clock sleeps, seeded randomness.

## Commits

[Conventional Commits](https://www.conventionalcommits.org/), written for the next reader.

```
feat(risk): flag unlimited approvals to unverified spenders

Spenders younger than 7 days without a Sourcify match now score red.
```

- Subject in the imperative, lower case, no trailing period, 72 characters at most.
- Body only when the *why* is not obvious from the diff. Wrap at 72.
- One logical change per commit. Formatting and refactors go in their own commits.
- Types: `feat`, `fix`, `refactor`, `perf`, `style`, `test`, `docs`, `build`, `ci`, `chore`.
- Scopes match the layout: `mobile`, `api`, `watcher`, `simulator`, `risk`, `core`, `core-ffi`, `design-system`, `docs`.

## Pull requests

- Small and focused. Over ~400 changed lines means it should probably be split.
- The description states what changed, why, how it was tested, and any security impact.
- UI changes include screenshots or a recording for iOS and Android.
- Changes that touch keys, signing, the server signature, auth or storage need a security
  review in addition to the regular one.
- Architecture changes come with an ADR in `docs/decisions/`.

## Security

- Report vulnerabilities as described in [SECURITY.md](SECURITY.md), never in a public issue.
- Never commit secrets, keystores, signing certificates, `.env` files or real seed phrases.
  Test mnemonics are the well-known public ones and are labelled as such.
- `cargo audit`, `cargo deny` and the JS dependency audit run in CI and must pass.
