# 0002. Crate split and FFI unsafe policy

- Status: Accepted
- Date: 2026-12-08

## Context

The app and the backend must agree byte for byte on transaction decoding, key derivation,
canonical request encoding and the signed-response payload. Two implementations would drift.
The app reaches Rust through a C ABI, which needs `unsafe`, while the project policy is
`#![forbid(unsafe_code)]` everywhere.

## Decision

Crates (directory, package name):

| Directory | Package | Kind | Role |
| --- | --- | --- | --- |
| `crates/core` | `vigil-core` | lib | Pure logic: decoders, BIP-39/32/44, transaction signing, canonical request encoding, signed-response payload and verification, persona slot format |
| `crates/core-ffi` | `vigil-core-ffi` | cdylib, staticlib | uniffi exports of `vigil-core`, nothing else |
| `crates/api` | `vigil-api` | bin + lib | HTTP API, response signer, request protection, migrations |
| `crates/watcher`, `simulator`, `risk` | `vigil-*` | lib or bin | Added when their first code lands |

Package names carry the `vigil-` prefix because a crate named `core` shadows the Rust
`core` library in paths.

Rules:

1. `vigil-core` is `#![forbid(unsafe_code)]`, has no I/O, no async runtime, no logging and no
   global state. Randomness enters only through `rand_core::OsRng` or a `CryptoRngCore`
   parameter, so tests can seed it.
2. Payload builders are shared: `vigil-api` signs exactly the bytes `vigil-core` verifies.
   There is no second encoder.
3. `vigil-core-ffi` is the only crate exempt from `forbid(unsafe_code)`. It uses
   `#![deny(unsafe_code)]` with a single scoped `allow` on `uniffi::setup_scaffolding!()`.
   If the generated code cannot be scoped that way, the crate drops the attribute and CI
   fails on any `unsafe` token in its hand-written sources instead. No hand-written `unsafe`
   either way.
4. Every exported function in `core-ffi` wraps its body in `std::panic::catch_unwind` and maps
   a panic to the function's `Internal` error variant. Callers treat `Internal` like any other
   failure: the operation does not happen. Release profiles keep `panic = "unwind"` so this
   works; an abort would also fail closed, but by crashing the app.
5. `core-ffi` validates every argument (lengths, ranges, UTF-8) before calling `core`; `core`
   validates again. FFI types are uniffi records and enums only; byte strings are `Vec<u8>`,
   integers above 2^53 are `u64` (a JS `bigint`).
6. `core-ffi` holds the only process-wide state on the Rust side: the server trust anchor,
   installed by native code ([0006](0006-signed-responses-and-server-key-trust.md)). Hardware
   operations that Rust needs mid-computation (PIN key binding, see
   [0004](0004-key-storage-and-persona-partitioning.md)) are uniffi callback interfaces
   implemented in Kotlin and Swift.
7. Two binding surfaces are generated from `core-ffi`: TypeScript through
   uniffi-bindgen-react-native (JSI) for the app, and Kotlin/Swift for the native signer
   module. Functions that take or return secrets belong to the signer surface only
   ([0003](0003-signing-boundary.md)).

## Consequences

- A single place to fuzz and mutation-test the logic that matters most.
- `core` cannot depend on anything that pulls in `unsafe` it controls; third-party crates with
  internal `unsafe` (RustCrypto, `k256`) are accepted and reviewed under
  [0009](0009-dependency-policy.md).
- `core` compiles for `aarch64-linux-android`, `armv7-linux-androideabi`, `x86_64-linux-android`,
  `aarch64-apple-ios`, `aarch64-apple-ios-sim` and the server target. Crates that do not build
  for mobile targets cannot enter `core`.

## Alternatives considered

- **Reimplementing logic in TypeScript:** two decoders, two verifiers, guaranteed drift.
- **Hand-written JNI and Swift C bindings:** more `unsafe`, more code to audit.
- **A second FFI crate for the signer surface:** a second unsafe-exempt crate to audit. Kept
  only as a fallback in [0003](0003-signing-boundary.md) if the TypeScript bindings cannot be
  generated without the signer exports.
