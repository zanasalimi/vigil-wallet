![Vigil, a wallet that reads the request before you sign it](https://raw.githubusercontent.com/zanasalimi/vigil-wallet/media/cover.jpg)

# Vigil

Vigil is a self-custody wallet for Ethereum and other EVM chains, on iOS and Android.

Emptying a wallet rarely takes its keys. It takes one signature: an unlimited approval, a permit, a
listing for nothing. Vigil reads the exact bytes it is about to sign, runs the transaction on a
copy of the chain, says what would happen in plain words, and gives a known trap no button to
press. It has a small backend, built so that a fully compromised server can cause a wrong or
missing warning, but never a theft.

> **Status: testnet only.** Vigil has not been audited by an outside party and must not hold real
> funds. See [project status](#project-status).

[How it works](docs/how-it-works.md) · [Security testing](docs/security-testing.md) ·
[Architecture](docs/architecture.md) · [Threat model](THREAT_MODEL.md) ·
[Watch the trailer](https://github.com/zanasalimi/vigil-wallet/blob/media/trailer.mp4)

## What it does

### A drainer gets no button to press

A site offers a free claim. The request behind it gives a scam address unlimited USDC. Vigil shows
what the bytes say, not what the site says, and the sheet has no way to confirm it.

[![A fake airdrop asks for unlimited USDC and Vigil blocks it](https://raw.githubusercontent.com/zanasalimi/vigil-wallet/media/drainer.gif)](https://github.com/zanasalimi/vigil-wallet/blob/media/drainer.mp4)

Every spender, recipient and contract in the request is checked for age, verified source and known
scams. Checks on the phone work without the server. [How a request is
judged](docs/how-it-works.md#signing-a-sites-request)

### Signatures are read, and your intent is checked

A permit costs no fee and moves nothing when you sign it, which is why phishing sites like it.
Vigil decodes permits, Permit2 and marketplace orders, then asks what you were trying to do. If
your answer and the request do not match, it stops.

[![A sign-in that is really a permit is caught by the intent question](https://raw.githubusercontent.com/zanasalimi/vigil-wallet/media/permit.gif)](https://github.com/zanasalimi/vigil-wallet/blob/media/permit.mp4)

### Look-alike addresses are caught

Attackers make addresses with the same first and last characters as one you use. Vigil lines both
up, marks every group that differs and waits for you to read them.

[![A look-alike address is caught while sending](https://raw.githubusercontent.com/zanasalimi/vigil-wallet/media/send.gif)](https://github.com/zanasalimi/vigil-wallet/blob/media/send.mp4)

Clipboard swaps, names that point somewhere new and wallets that forward their money are caught on
the same screen. [How sending works](docs/how-it-works.md#sending)

### Old permissions can be taken back

Every contract that can still spend your tokens, with the risky ones first. Each grant is read from
the chain again before it is shown. The phone builds the revoke, so the server cannot
slip in a different call.

[![A risky approval is revoked](https://raw.githubusercontent.com/zanasalimi/vigil-wallet/media/revoke.gif)](https://github.com/zanasalimi/vigil-wallet/blob/media/revoke.mp4)

### Savings that cannot leave in a hurry

A vault makes a withdrawal wait 24 or 48 hours. A person you trust sees it on their own phone and
can stop it, but can never take the money. For something urgent, both of you can sign and send at
once.

[![A guardian stops a withdrawal from a vault](https://raw.githubusercontent.com/zanasalimi/vigil-wallet/media/vault.gif)](https://github.com/zanasalimi/vigil-wallet/blob/media/vault.mp4)

[How the vault and the guardian work](docs/how-it-works.md#the-vault)

### Keys that stay on the phone

The words are made on the phone and sealed with your password and the phone's secure hardware
together, so a copy of its storage is useless anywhere else. No part of the app's JavaScript ever
sees them.

[![Creating a wallet and its recovery words](https://raw.githubusercontent.com/zanasalimi/vigil-wallet/media/wallet.gif)](https://github.com/zanasalimi/vigil-wallet/blob/media/wallet.mp4)

### And also

- **Alerts after signing.** If a contract you approved is upgraded, changes hands or starts draining
  people, the phone tells you. The server sends the same public feed to everyone and does not know
  whom a warning concerns.
- **A second password for being forced to unlock.** It opens a different wallet with the same
  screens, storage size and unlock time.
- **An encrypted backup file** with its own password, next to the usual 12 words.
- **Up to eight wallets**, imported keys and watch-only addresses.
- **No accounts and no tracking.** Requests carry no identity. There is no analytics code, and the
  server does not log IPs or addresses.

## How a signature happens

![A request goes from the site through the app and the backend to the signer on the phone, and only a signed transaction comes out](docs/architecture.svg)

1. The app reads the nonce and fees from two independent nodes. If they disagree on the nonce,
   signing waits.
2. The backend runs the transaction on the next block and on later ones, to catch contracts that
   behave well only once. Its answer is signed and names the exact transaction it is about.
3. The Rust core decodes the bytes, checks every answer against a key built into the app, and takes
   the most severe result. A missing or forged answer counts as no answer, never as safe.
4. A native sheet shows what the core read and asks what you meant to do.
5. You hold to sign. The phone's hardware confirms it is you, and the core signs only if nothing on
   the sheet has changed.

JavaScript is treated as if it could be compromised. It can ask for a signature, but cannot make
one, lower a warning or replace the server's key.

## Security testing

| | |
| --- | --- |
| Internal audits of the whole codebase | 2. No critical findings, and no high finding left open |
| Attack fixtures | 46 attacks, 33 harmless twins that must stay clean |
| Tests | About 6,500 for the app, 2,300 in Rust, 1,100 in Kotlin and Swift |
| Fuzzing | 11 parsers, 30 minutes each, no crashes |
| Mutation testing | Risk engine, simulator, decoders, policy and pairing: every surviving change tested or explained |
| Vault contracts | Invariant tests, and the pinned Safe code rebuilt from source and compared byte for byte |

[Security testing](docs/security-testing.md) lists each attack, what happened, the test that proves
it, what the audits found and what has not been tested yet. These audits are the project's own; an
outside review has not taken place.

The rules every change is held to:

1. Private keys and recovery words never leave the device.
2. The backend cannot move funds.
3. An unverifiable server answer counts as unavailable, never as safe.
4. When the app is unsure, signing gets harder, and it says why.
5. Amounts are integers from end to end.

To report a vulnerability, follow [SECURITY.md](SECURITY.md).

## What is in the repository

| Path | What |
| --- | --- |
| `apps/mobile` | Expo app, the native signer module in Kotlin and Swift, end-to-end flows |
| `crates/core` | Decoders, key derivation, signing policy, vault and pairing rules, server answer checks |
| `crates/core-ffi` | Thin uniffi layer that exposes the core to the app |
| `crates/api` | Axum API, answer signing, request protection, migrations, and the `vigil-watcher` binary |
| `crates/simulator` | Transaction simulation on `revm` |
| `crates/risk` | Risk rules for spenders, recipients and contracts |
| `crates/watcher` | Contract and vault monitoring |
| `crates/pads` | Deploys the inert vaults that make vault traffic look the same for everyone |
| `contracts` | The canceller contract, and tests against the real Safe and Delay code |
| `fixtures/attacks` | Attack and control inputs shared by every layer's tests |
| `fuzz` | `cargo fuzz` targets |
| `design-system` | Brand, tokens, components and motion |

## Building and running

Requirements: Git, [Rust](https://rustup.rs) (the toolchain in `rust-toolchain.toml` installs
itself), Node.js 24 with pnpm 12 (`corepack enable`), [just](https://just.systems) and Docker.
`just check` also uses `sqlx-cli` 0.9.1, `cargo-deny` and `cargo-audit`, and Foundry for the
contracts (skipped locally when it is not installed). The Android app needs the Android SDK and NDK
and `cargo-ndk`; the iOS app builds on macOS with Xcode.

```sh
pnpm install
just check          # format, lint, typecheck, tests, release gate, query check, audits
```

`just check` is the same command CI runs. Docker must be running: the query check and the API
integration tests start their own Postgres and Redis containers.

### Backend

```sh
cp .env.example .env        # fill in the passwords and the public origin
mkdir -p secrets
cargo run -p vigil-api --bin vigil-api -- key generate secrets/signing.key
just dev                    # Postgres, Redis, migrations and the API, waits until healthy
```

Rate limits count the address of the TCP peer and ignore forwarding headers, so do not put a
reverse proxy or load balancer that opens its own connections in front of the API: all clients
would share one limit and any one of them could use it up. The API speaks plain HTTP, so
whatever adds TLS in a public deployment has to pass the client's source address through.

The API listens on `127.0.0.1:8080`. Without `ALCHEMY_API_KEY`, simulation, approvals and
contract watching answer `unavailable`, and the app treats that as "could not check". The signing
key file stays out of Git; `vigil-api key show` prints the public key and fingerprint of the
file `VIGIL_SIGNING_KEY_FILE` names. The watcher is a separate binary, `vigil-watcher`, in the
same crate. [docs/development.md](docs/development.md) covers the watcher, running without
provider keys and what CI runs.

### App

```sh
VIGIL_DEV_FIXTURES=1 pnpm --filter @vigil/mobile android
```

This builds the Rust core for Android, generates the bindings and installs a development build
on a running emulator or connected device. The app reads `EXPO_PUBLIC_VIGIL_API_URL` and
`EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID` from `.env`. Development builds pin only the committed
development server key, so answers from a backend that signs with a newly generated key do not
verify and count as unavailable. Release builds refuse the development key, and
`just release-gate` fails if it leaks into a release. [docs/development.md](docs/development.md)
has a development build that trusts a local API.

## Testing

| Layer | How |
| --- | --- |
| Unit | `cargo test`, Jest, and Kotlin and Swift tests in the signer module |
| Property | `proptest` and `fast-check` on decoders, parsers, key derivation, signed answers and addresses |
| Attack fixtures | [`fixtures/attacks`](fixtures/attacks/README.md), read by the Rust and the app tests alike |
| Simulation | Recorded chain state replayed in `revm`. A read outside the recording fails the test instead of returning zero |
| Integration | The API against real Postgres and Redis in containers |
| Contracts | Foundry unit, fuzz and invariant tests (`just contracts`) |
| Fuzzing | `cargo fuzz`: one minute per target on pull requests that touch the core, longer every week |
| Mutation | `just mutants` for Rust, `just mutation` for the app's parsing. Run locally, not on every push |
| End to end | 21 Maestro flows and 3 with two phones, driven by a test site (`just e2e`) |

Apart from the end-to-end flows, tests use no live network, no sleeps and seeded randomness.

## Project status

- **Test networks only.** Sepolia, Base Sepolia, Arbitrum Sepolia, OP Sepolia and Polygon Amoy.
  Vaults work on Base Sepolia. A mainnet mode exists behind a switch in Settings; do not use it
  with real funds.
- **No outside audit** and no published release. CI builds the Android release and checks it.
- **Android** has been tested end to end on emulators.
- **iOS** has been tested with unit tests and on cloud simulators. Face ID, Secure Enclave prompts,
  the camera permission and pairing between two phones have not been run on a physical iPhone.
  Push is not set up there, so alerts arrive by polling, about 20 seconds later.

## Documentation

| Document | For |
| --- | --- |
| [How it works](docs/how-it-works.md) | Each flow, step by step |
| [Security testing](docs/security-testing.md) | Attacks, results, audit findings, gaps |
| [Architecture](docs/architecture.md) | Components, trust boundaries, the signing sequence |
| [Threat model](THREAT_MODEL.md) | Threats, mitigations and accepted risks |
| [Decision records](docs/decisions/README.md) | Why it is built this way, and what was rejected |
| [API and FFI contracts](docs/api/contracts.md) | Exact formats and signatures |
| [Development](docs/development.md) | Running the backend, the watcher and a local app |
| [Working agreement](AGENTS.md) | Rules for every change |

## License

[MIT](LICENSE). Third-party data and its licence are listed in [NOTICE](NOTICE).
