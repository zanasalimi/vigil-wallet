# 0010. End-to-end testing without a Mac

- Status: Accepted, amended by [0020](0020-ci-coverage-and-backend-without-provider-keys.md)
- Date: 2026-12-08

## Context

Onboarding, send, sign, revoke and vault flows need end-to-end tests on iOS and Android.
Development happens on Windows, with no Mac and no iPhone available. Android emulators run on
Windows and on Linux CI runners; the iOS simulator needs macOS.

## Decision

- **Framework:** Maestro on both platforms. Flows are YAML, shared between platforms, and run
  against release-like builds without instrumenting app code.
- **Android:** locally on the Windows emulator, and in CI on GitHub Actions Linux runners with
  a KVM-accelerated emulator, on every PR.
- **iOS:** a GitHub Actions macOS runner, free for public repositories, builds the Rust
  xcframework, runs `expo prebuild` and `xcodebuild` for the simulator (no signing, no paid
  Apple account), boots a simulator and runs the same flows on `main` and nightly. EAS
  simulator builds need a paid plan, so they are not used. Before the repository is public,
  the Rust side is type-checked for the iOS targets on every change.
- **Test-only key paths:** the simulator has no Secure Enclave, and emulator images have no
  StrongBox. The E2E build profile alone enables software stand-ins for the `kek`, `presence`,
  `wrap` and `bio` keys; a config test asserts the flag is absent from release
  profiles, and release builds fail to start if the software path is linked.

**Not covered by E2E, and therefore residual risk** until tested on hardware: Secure Enclave
and StrongBox behaviour, Face ID and Touch ID prompts and enrolment-change invalidation,
`BiometricPrompt` on real sensors, hardware-backed PIN binding and its timing, real push
delivery, `FLAG_SECURE` and iOS capture blocking on real screens. Android hardware paths are
checked manually on a physical device each release; iOS hardware paths remain untested until
an iPhone is available, and the threat model says so.

## Consequences

- One set of flows for both platforms; Android failures reproduce locally.
- iOS regressions surface after merge, not on the PR, because macOS runners are slower and
  scarcer.
- The software key path is test code that must never ship; it is guarded by both a config test
  and a runtime check.

## Alternatives considered

- **Maestro Cloud:** paid.
- **EAS Workflows Maestro jobs:** works, but consumes plan quota; the free macOS runner does the
  same job.
- **Detox:** stronger synchronisation, but more native setup and its iOS tooling assumes a local
  Mac.
- **Android-only E2E:** leaves iOS flows entirely to manual testing.
