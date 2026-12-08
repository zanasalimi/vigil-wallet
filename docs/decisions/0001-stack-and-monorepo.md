# 0001. Stack and monorepo

- Status: Accepted
- Date: 2026-12-08

## Context

Vigil is a mobile wallet with a Rust backend and a Rust core shared by both. The app must
build for iOS without a local Mac, the backend must run with one `docker compose up` and no
paid keys, and the whole repository must build and test from a clean Windows clone as well
as on Linux CI.

## Decision

One repository, two workspaces.

| Area | Choice | Why |
| --- | --- | --- |
| App | Expo (dev builds, New Architecture), Expo Router, TypeScript `strict` | iOS builds on EAS macOS workers; native modules allowed |
| App chain access | `viem` | Typed, audited, no floats in value handling |
| Shared logic | Rust `core`, exposed through `core-ffi` (uniffi) | One implementation of decoding, derivation and verification for app and server ([0002](0002-crate-split-and-ffi-unsafe-policy.md)) |
| API | Axum on Tokio | Tower middleware for auth, limits and timeouts |
| Storage | Postgres via `sqlx` (compile-time checked), Redis | Typed queries; Redis for nonces, rate limits and caches |
| Chain access, backend | `alloy`; simulation on `revm` | Same type family as `core` |
| Infra | Docker Compose, GitHub Actions | Self-host in one command; CI calls the same entry point as developers |

Layout follows `AGENTS.md`: `apps/mobile`, `crates/*`, `docs/`, `design-system/`.

- **Cargo:** single workspace at the root, edition 2024, resolver 3, toolchain pinned in
  `rust-toolchain.toml`. Crates are added only when they have code. Shared dependency
  versions live in `[workspace.dependencies]`.
- **JavaScript:** pnpm workspace with `node-linker=hoisted`, because Metro and React Native
  autolinking expect a flat `node_modules`. Node and pnpm versions pinned (`packageManager`
  and `engines`).
- **Task runner:** `just`. `just check` runs format check, lint, typecheck, tests and audits
  for both workspaces and is the only command CI runs. The `justfile` sets
  `windows-shell` explicitly so recipes behave the same in PowerShell and on Linux.
- **Android native builds** run on Windows with `cargo-ndk`; **iOS Rust** compiles on the
  EAS macOS worker as a build step. No developer needs a Mac.
- **Language:** English only in v1, left-to-right. All user-facing strings live in one
  catalogue, so adding a language later is additive.
- Long paths are enabled (`core.longpaths`) because hoisted React Native trees exceed 260
  characters on Windows.

## Consequences

- Every rule in `AGENTS.md` applies across both languages; CI is one job graph.
- Two package managers and two lockfiles (`Cargo.lock`, `pnpm-lock.yaml`), both committed.
- iOS feedback comes from EAS, which is slower than a local build. Mitigated by keeping
  platform-specific native code small.
- Expo upgrades touch native modules and the Rust bindings together; they go in their own PRs.

## Alternatives considered

- **Bare React Native:** full control, but iOS builds need a Mac.
- **Flutter or native Swift/Kotlin:** two UI codebases or a weaker JS/EVM ecosystem; no gain
  for a single-maintainer project.
- **Separate repositories for app and backend:** shared types and the core would need
  publishing and versioning; atomic changes across the FFI become impossible.
- **Turborepo or Nx:** caching is not a bottleneck at this size; `just` is enough and easier
  to read.
- **Make:** poor Windows support.
