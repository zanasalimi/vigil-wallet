# Vigil

Vigil is a self-custody wallet for Ethereum and other EVM chains, for iOS and Android.
Phishing rarely needs your keys; it needs one signature: an unlimited approval, a permit, a
marketplace listing for nothing, or a transaction that does something other than what the
screen says. Vigil decodes every request from the exact bytes it is about to sign, simulates
it, checks it against what you said you wanted to do, and makes signing harder, never easier,
when it cannot be sure. A small backend helps with simulation, risk data and contract
flags, but it is built so that a fully compromised server can cause a wrong or missing
warning, never a theft.

> **Status: testnet only.** Vigil has not been audited and must not hold real funds. See
> [Project status](#project-status).

## What it does

- **Shows what it signs.** The summary on the signing sheet is produced by the Rust core from
  the exact transaction or typed-data bytes it signs, and drawn by a native sheet (Jetpack
  Compose, SwiftUI), not by JavaScript. Each signature needs device user presence or the Vigil
  PIN. Keys, the seed and the PIN never reach JavaScript.
- **Fails closed.** `eth_sign` does not exist. Blind `personal_sign` of a hash or unreadable
  bytes, typed data without a chain or verifying contract, unknown chains and EIP-7702
  delegations to unlisted contracts are refused in the core. When a simulation or risk answer
  is missing, invalid or expired, the sheet says it could not check and asks for a hold instead
  of a tap. A red result shows no confirm button at all.
- **Trusts the server only as far as it can verify it.** Every answer that influences signing
  is signed with Ed25519, bound to the request, chain, block and a lifetime of at most five
  minutes, and verified inside the core against a pinned public key. An answer that does not
  verify counts as no answer. A server verdict can make signing stricter, never looser.
- **Simulates twice.** Transactions run on `revm` at the next block and again fifty blocks
  later, so a contract that pays out only after a delay or reads the block environment shows
  a different result. Balance changes come from the simulation, not from the calldata. Proxy
  implementations are read again just before broadcast.
- **Checks intent.** Before a dapp request is signed, you say what you meant to do: send, swap,
  approve or sign in. The core compares that with the decoded request and the simulated
  balance changes; a mismatch blocks signing.
- **Reads approvals, permits and orders.** Unlimited and collection-wide approvals, EIP-2612
  and Permit2 permits, and Seaport orders are decoded into plain language. Spenders and
  recipients are checked against risk data (contract age, Sourcify verification), and a
  spender with no contract code is red. Unlimited approvals can be narrowed to an exact amount
  before signing.
- **Revokes.** The Approvals screen lists token and NFT approvals. Revokes are built only by
  the core, and a one-tap revoke is offered only when the simulation shows exactly that one
  permission removed.
- **No accounts, no tracking.** Requests to the backend carry no identity, only a nonce and a
  proof of work. There is no analytics SDK, and logs never contain IPs, addresses, keys or
  request bodies.

## In progress

These parts of the design are unfinished and are not described as working anywhere else in
this document:

- **Vault with a guardian.** A Safe owned by the phone and a second "guardian" phone, with
  delayed withdrawals the guardian can cancel.
- **Post-signing alerts.** The watcher already publishes a signed flag feed, and the API
  accepts anonymous push tokens and registrations of vaults to watch. Matching the feed
  against the user's own approvals on the phone, registering the phone's token and the alert
  screens are still being built.
- **Duress PIN verification.** The second PIN exists: it is set during onboarding or in
  Settings and opens a decoy wallet. Proving on both platforms and on hardware that the decoy
  cannot be told from the real wallet is still in progress.

## Architecture

```mermaid
flowchart LR
  subgraph phone["Phone"]
    js["App<br/>Expo, React Native, TypeScript"]
    native["Native signer module<br/>Kotlin, Swift<br/>PIN pad, signing sheet"]
    hw["Secure hardware<br/>Android Keystore, Secure Enclave"]
    core["Rust core via uniffi<br/>decode, policy, verify, sign"]
    js -- "request, signed verdicts" --> native
    native -- "prepare, sign" --> core
    native --- hw
    js -. "TypeScript bindings,<br/>no secret-handling functions" .-> core
  end

  subgraph backend["Backend, Rust"]
    api["API, Axum<br/>request protection, response signing"]
    sim["Simulator, revm"]
    risk["Risk engine"]
    watcher["Watcher"]
    db[("Postgres, Redis")]
    api --> sim
    api --> risk
    api --> db
    watcher --> db
  end

  rpc["RPC endpoints"]

  js -- "anonymous requests" --> api
  api -- "Ed25519-signed answers" --> js
  js -- "nonce, fees, broadcast" --> rpc
  api --> rpc
  watcher --> rpc
```

- **What never leaves the device:** the seed, private keys, PINs and decrypted wallet data. Keys live in
  encrypted slots sealed under a key derived from the PIN together with the phone's secure
  hardware, so a guess at the PIN is only possible on that phone.
- **The signing path** runs from the native module into the Rust core and back. JavaScript can
  ask for a signature and pass the server's signed answers along, but it cannot obtain a
  signature by itself, lower a verdict, or set the pinned server key.
- **The backend** simulates, scores risk and serves the signed flag feed. It holds no
  user keys and no user addresses. It stores only anonymous push tokens (provider, token and
  the day it was registered, with no link to an address) and a public 30-day set of vaults to
  watch. The app keeps working without it, with the "could not check" caution on every
  signature.
- **The app talks to RPC nodes directly** for balances, nonces, fees and broadcast, and
  cross-checks values that affect signing, such as the nonce, across two independent
  endpoints. The nonce always comes from the chain, never from app state.

[docs/architecture.md](docs/architecture.md) has the signing flow step by step.

| Path | What |
| --- | --- |
| `apps/mobile` | Expo app, the native signer module, Maestro E2E flows |
| `crates/core` | Decoders, key derivation, signing policy, signed-response checks |
| `crates/core-ffi` | Thin uniffi layer exposing the core to the app |
| `crates/api` | Axum HTTP API, response signer, request protection, migrations |
| `crates/simulator` | Transaction simulation on `revm` |
| `crates/risk` | Risk rules, intent comparison, address-poisoning similarity |
| `crates/watcher` | Contract monitoring that produces the public flags |
| `fixtures/attacks` | Attack and control inputs shared by every layer's tests |
| `fuzz` | `cargo fuzz` targets |
| `design-system` | Brand, tokens, components and motion guidelines |
| `docs` | Architecture, API and FFI contracts, decision records |

## Security model

The full analysis is in [THREAT_MODEL.md](THREAT_MODEL.md): assets, trust boundaries,
adversaries from phishing dapps to a malicious backend operator and a coercer, every threat
with its mitigation and status, and the residual risks accepted on purpose. Each design choice
behind it, with the alternatives that were rejected, is recorded in the
[architecture decision records](docs/decisions/README.md). The rules every change is reviewed
against are in [AGENTS.md](AGENTS.md#non-negotiable-invariants).

In short:

1. Private keys and seed phrases never leave the device.
2. The backend cannot move funds.
3. Server responses that influence signing are signed and checked against a pinned key; an
   unverifiable response counts as unavailable, never as safe.
4. When the app is unsure, signing gets harder, and the reason is shown in plain language.
5. Amounts are integers end to end. No floating point touches a value.

Please report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## Building and running

Requirements: Git, [Rust](https://rustup.rs) (the toolchain in `rust-toolchain.toml` installs
itself), Node.js 24 with pnpm 12 (`corepack enable`), [just](https://just.systems) and Docker.
`just check` also uses `sqlx-cli` 0.9.1, `cargo-deny` and `cargo-audit`. The Android app needs the
Android SDK and NDK and `cargo-ndk`; the iOS app builds on macOS with Xcode.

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
| Unit | `cargo test` across the workspace, Jest on the app, Kotlin and Swift tests in the signer module |
| Property | `proptest` and `fast-check` on decoders, input parsers, key derivation, signed responses, intent comparison and address handling |
| Attack fixtures | [`fixtures/attacks`](fixtures/attacks/README.md): drainers, permits, Seaport orders, EIP-7702, blind signing, address poisoning, clipboard swaps, malicious links and QR codes, each paired with benign controls that must stay clean. The Rust risk tests and the app tests load the same files |
| Simulation | Recorded chain state replayed in `revm`; a read outside the recording fails the test instead of reading zeros |
| Integration | The API against real Postgres and Redis in containers, configured as in `docker-compose.yml` |
| Fuzzing | `cargo fuzz` on calldata, EIP-712 typed data, EIP-7702 authorizations and transactions, `personal_sign` payloads, EIP-681 links, WalletConnect pairing links, deep links and displayed text |
| Mutation | `cargo mutants` on the core, simulator and risk engine; Stryker (`just mutation`) on the app's amount, address and WalletConnect parsing |
| End to end | Maestro flows for onboarding, backup, lock and lockout, send, signing and WalletConnect, driven by a test dapp (`just e2e`) |

Unit, property, fixture and integration tests are deterministic: no live network, no sleeps,
seeded randomness. The E2E send and WalletConnect flows use Sepolia and the public relay.
Mutation testing is slow and runs locally rather than on every push. CI runs a 60 second fuzz
smoke test per target on pull requests that touch the core, and a longer run every week.

## Project status

- **Testnets only.** The app supports Sepolia, Base Sepolia, Arbitrum Sepolia, OP Sepolia and
  Polygon Amoy. A mainnet mode exists behind a switch in Settings; do not use it with real
  funds.
- **Not audited.** No external security review has taken place. There is no production server
  key and no release build.
- **Android** is the primary platform: the E2E flows run on the Android emulator.
- **iOS** builds in CI for the simulator, where the Swift unit tests and a subset of the E2E
  flows run. Nothing iOS-specific that depends on hardware (Secure Enclave, Face ID, capture
  blocking, push delivery) has been tested on a physical iPhone yet.
- Mitigations still marked Planned in the [threat model](THREAT_MODEL.md) are design
  commitments without a test that proves them.

## License

[MIT](LICENSE). Third-party data and its licence are listed in [NOTICE](NOTICE).
