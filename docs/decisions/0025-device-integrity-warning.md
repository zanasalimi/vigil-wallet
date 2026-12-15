# 0025. Device integrity warning

- Status: Proposed
- Date: 2026-12-15

## Context

A rooted or jailbroken phone, or a repackaged copy of the app, can read memory, hook the signer
and change what the screen shows. The threat model puts such devices out of scope: the app
warns but makes no claim of safety. Today it does not warn at all. Any check the app runs on the
phone can be hidden from by the same attacker, and the backend stores nothing per device, so
there is no server-side answer to lean on.

## Decision

**Local probes in the native signer, one call.** The signer module answers
`deviceIntegrity()` with three things: the device (`clean`, `compromised` or `unknown`), the
installed app (`verified`, `unverified_build`, `tampered`, `not_checked` or `unknown`) and the
kinds of evidence found. Android checks for `su`, test keys, Magisk and writable system
partitions by file existence and mount tables, and never starts a process, so a root manager
never prompts. iOS checks jailbreak files, URL schemes, a write outside the sandbox and injected
libraries. Probes that fail make the answer `unknown`, never `clean`.

**App signature on Android.** Every signer of the installed APK must have its SHA-256 in a list
fixed at build time. A release build fails if the list is missing or malformed, so a release
always checks. Debug builds carry no list and report `unverified_build`. iOS enforces code
signing itself and reports `not_checked`.

**Warn, never block.** `compromised` or `tampered` shows a permanent warning on Home and the
lock screen, and the native confirmation sheet shows a line of its own, read from the native
probes rather than from JavaScript, so a modified bundle cannot hide it where the user decides.
`unknown` shows a quieter "could not check this phone" notice. Nothing is blocked: signing,
sending, receiving and unlock work as before.

**Nothing leaves the phone.** The answer is not sent to the server and not logged. It carries
enum values only: no paths, package names, digests or device identifiers. Only the set of signal
kinds is kept, install-level, so the lock screen can warn before the probes finish, and a
tampered app is shown there before the password is entered. It is read on launch and on return
to the foreground and is the same in both personas. A compromised or tampered result also stops
the protection status from saying "Protected" ([0024](0024-protection-status.md)).

## Consequences

- A determined attacker hides from every probe; the warning helps honest users who did not know
  their phone was modified, or who installed a repackaged app.
- Emulators and developer images report `compromised`; the iOS simulator reports `unknown`.
- The release pipeline must provide the certificate fingerprint; the build enforces it.
- iOS declares four URL schemes it queries, which is visible in the app's Info.plist.

## Alternatives considered

- **Block signing on a compromised device:** heuristics fail open against the attacker they
  target, so blocking would mostly lock out users of custom ROMs while adding no protection.
- **Play Integrity or App Attest:** needs a Google or Apple service and a server to verify the
  token, which the blind backend does not do and would link a device to its requests.
- **Parse hardware key attestation for the verified boot state:** a stronger signal, but it
  means parsing attacker-supplied certificate chains in native code and varies by vendor; the
  result would still only be a warning.
