![Vigil](https://raw.githubusercontent.com/zanasalimi/vigil-wallet/media/cover.jpg)

# Vigil

A self-custody wallet for Ethereum and other EVM chains, on iOS and Android, that works out what a
signature would do before it lets you give one.

> **Status: a portfolio project, testnet only.** The security work described here is the project's
> own. No outside party has audited Vigil, and it must not hold real funds. It has no website and no
> published app, and it is not affiliated with any other wallet or product of the same name.

**Contents:** [Overview](#overview) · [What it defends against](#what-it-defends-against) ·
[Architecture](#architecture) · [Design decisions](#design-decisions) ·
[When something fails](#when-something-fails) · [Security](#security) · [Testing](#testing) ·
[Performance](#performance) · [Limits](#limits) · [Reading the code](#reading-the-code) ·
[Building and running](#building-and-running) · [Documentation](#documentation)

## Overview

**The problem.** Emptying a wallet rarely takes its keys. It takes one signature: an unlimited
approval, a permit, a marketplace listing for nothing. The site describes the request, the wallet
shows a contract address and a hex string, and the person taps confirm.

**The approach.** Three ideas shape the whole system:

1. **The bytes are the only truth.** One Rust core decodes the exact bytes it will sign, writes the
   summary from them, and signs only if the confirmed summary still matches. Nothing a site, the
   app's JavaScript or the server says can replace what the bytes say.
2. **The server advises, the phone decides.** Simulation and risk data need a backend, so the
   backend is treated as an attacker. Its answers are signed, tied to one request and expire within
   minutes. It cannot cause a signature, and it cannot lower a warning the phone raised.
3. **Doubt makes signing harder.** A missing check is a warning, not a pass. A known trap has no
   confirm button.

A signature is not the last chance to act, so Vigil also covers what comes after: it watches the
contracts you approved, revokes old permissions, and offers a vault where a withdrawal waits long
enough for a second person to stop it.

**What was built**

| Part | What it does | Built with |
| --- | --- | --- |
| Mobile app | Onboarding, balances, send and receive, WalletConnect, approvals, vaults, alerts, settings | Expo, React Native, TypeScript, Reanimated, viem |
| Native signer | Password entry, hardware keys, sealed storage, signing sheet, attempt counter | Kotlin and Jetpack Compose, Swift and SwiftUI |
| Rust core | Decoders, signing policy, key derivation, server answer checks, vault and pairing rules | Rust, uniffi |
| Backend | Simulation, risk scoring, approval history, signed flag feed, contract and vault watcher | Axum, revm, alloy, Postgres, Redis |
| Contracts | A guardian-only canceller for a Safe with a Zodiac Delay module | Solidity, Foundry |

**What was checked**

| Check | Result |
| --- | --- |
| Automated tests | 6,547 for the app, 2,261 in Rust, 618 in Kotlin, 476 in Swift, 40 for the contracts |
| Attack scenarios | 46 attack inputs with an expected verdict, and 33 harmless ones that must stay clean |
| Property tests and fuzzing | 85 Rust properties. 11 fuzz targets over every parser of outside input, 30 minutes each, no crash |
| Mutation testing | Risk engine, simulator, decoders, signing policy and pairing records. Each surviving change was killed with a test or shown to have no effect |
| Line coverage | Core 97.7%, simulator 94.5%, risk engine 99.2% |
| End to end | 21 single-phone flows and 3 two-phone flows on Android emulators, and a set on iPhone simulators, with real testnet transactions |
| Internal audits | Two: one of the vault, guardian and alert work, one of the whole codebase. No critical finding. Five high findings in the audits and fix reviews, all closed |

## What it defends against

| Attack | What Vigil does |
| --- | --- |
| A fake claim page asks for an unlimited approval | Reads the approval from the bytes, checks the spender, blocks it |
| A "sign in" that is really a permit | Decodes the permit and asks what you meant to do. The wrong answer stops the signature |
| A marketplace listing that pays nothing | Shows what you give and what you get, at the worst price the order allows, and blocks it |
| A contract that behaves well only while it is being simulated | Runs it on later blocks too, and tracks block, fee and randomness reads that influence where value goes |
| A look-alike address placed in your history | Hides the bait, compares both addresses group by group, asks for an acknowledgement |
| An EIP-7702 delegation, `eth_sign`, or a hash dressed up as a message | Refuses in the core |
| An approval that turned bad months later | Watches approved contracts for upgrades, new owners and drains, and builds the revoke on the phone |
| A stolen phone or recovery phrase | A vault delays withdrawals by 24 or 48 hours, and a guardian can stop them |
| Being forced to unlock | A second password opens a different wallet with the same look, size and timing |

[![A fake airdrop asks for unlimited USDC and Vigil blocks it](https://raw.githubusercontent.com/zanasalimi/vigil-wallet/media/drainer.gif)](https://github.com/zanasalimi/vigil-wallet/blob/media/drainer.gif)

More recordings: [a hidden permit](https://github.com/zanasalimi/vigil-wallet/blob/media/permit.gif), [a look-alike address](https://github.com/zanasalimi/vigil-wallet/blob/media/send.gif),
[revoking an approval](https://github.com/zanasalimi/vigil-wallet/blob/media/revoke.gif), [a guardian stopping a withdrawal](https://github.com/zanasalimi/vigil-wallet/blob/media/vault.gif),
[creating a wallet](https://github.com/zanasalimi/vigil-wallet/blob/media/wallet.gif), [the trailer](https://github.com/zanasalimi/vigil-wallet/raw/media/trailer.mp4)
(46 seconds, a 10 MB download).

## Architecture

```mermaid
flowchart TB
  site["Site<br/>over WalletConnect"]
  subgraph phone["Phone"]
    app["App<br/>TypeScript, holds no secret"]
    signer["Native signer<br/>password, signing sheet, storage"]
    core["Rust core<br/>decode, decide, sign"]
    hw["Secure hardware<br/>Keystore, Secure Enclave"]
  end
  subgraph server["Backend, holds no wallet keys and no accounts"]
    api["API<br/>simulation in revm, risk rules, signed answers"]
    db[("Postgres, Redis")]
    watcher["Watcher<br/>contracts and vaults"]
  end
  nodes["RPC nodes<br/>two per chain"]
  guardian["Guardian's phone"]

  site -- "request" --> app
  app -- "nonce, fees, broadcast" --> nodes
  app <-- "anonymous request, signed answer" --> api
  app -- "request and answers" --> signer
  signer --> core
  signer --> hw
  signer <-- "QR codes" --> guardian
  api --> db
  watcher --> db
  watcher -. "empty push" .-> app
```

### What each part is trusted with

| Part | Holds | If an attacker controls it |
| --- | --- | --- |
| App, JavaScript | Public data and screens | Can mislead on ordinary screens and withhold requests. Cannot sign, see a secret, change the signing sheet or lower a verdict |
| Native signer and core | Sealed keys, the server's public key, pinned vaults | This is the trusted base: everything rests on it, so every input to it is checked again |
| Secure hardware | Keys that cannot be exported | Out of scope. It binds each password guess to this phone and confirms presence |
| Backend | Contract facts, a public flag feed, unlinked push tokens | Can stay silent, warn falsely, or vouch for a bad contract, which turns a block into a warning. Cannot move funds or undo a refusal |
| One RPC node | Nothing | Can delay a signature by disagreeing. Cannot choose the nonce or raise the fee |
| Guardian's phone | Half of the vault's signatures | Can refuse and can stop a withdrawal. Cannot take anything |

### From request to signature

![A request goes from the site through the app and the backend to the signer on the phone, and only a signed transaction comes out](docs/architecture.svg)

1. **Read the chain.** The app reads nonce and fees from two independent nodes. A different nonce
   stops the request. The lower fee reading wins, so one node cannot raise the cost.
2. **Simulate.** The backend runs the transaction in `revm` on the next block, then on up to seven
   later ones, the last 300 blocks further on. Its answer names the digest, chain and block.
3. **Score.** The core lists every party in the bytes. The server gives a signed verdict for each:
   age, verified source, code, known scams. The app reads the code at each spender itself.
4. **Decide.** The core decodes the bytes, verifies each answer against the public key built into
   the app, and takes the most severe result. An answer that does not verify does not count.
5. **Ask.** A native sheet shows the core's summary and asks what you were trying to do. The core
   writes the choices: one is true for these bytes and two are the excuses scams use.
6. **Confirm.** Holding the button makes a hardware key sign a digest of everything on the sheet.
   The core rebuilds the sheet, requires the same digest, and only then signs.
7. **Send.** Proxy contracts are read once more. If their code changed, nothing is sent.

### Keys on the device

```text
slot key = HKDF-SHA256( Argon2id(password, salt) || hardware(Argon2id output) )
```

Argon2id is tuned on each phone to take about half a second, with a floor of 64 MiB. The second half
comes from a key inside the Android Keystore or the Secure Enclave, so a copied file cannot be
attacked elsewhere. The recovery phrase is sealed under the slot key with XChaCha20-Poly1305.

There are always two slots, two stores of the same fixed size and two parallel unlock attempts,
whether or not a second password exists. That is what makes the second wallet deniable: the design
leaves no difference in files, sizes, timing or requests. The few remaining tells, such as a hostile
server that correlates IP addresses, are listed in the threat model.

### Alerts from a server that knows nobody

The watcher follows contracts, not people. It publishes one signed feed of facts such as "this proxy
was upgraded", the same for every install. A push carries no content. The phone fetches the feed,
verifies it, and matches it against its own approvals and vaults. The server never learns whom an
alert concerned.

### The vault

```mermaid
flowchart LR
  owner["Owner's phone"] -- "queue, alone" --> delay["Delay module<br/>24 or 48 hours"]
  delay -- "after the wait" --> safe["Safe<br/>two owners, both needed"]
  guard["Guardian's phone"] -- "stop" --> cancel["Canceller"] --> delay
  owner -- "both sign: send at once" --> safe
  guard -- "both sign: send at once" --> safe
```

The two phones pair by showing each other QR codes, with a commit and reveal exchange and a six-digit
code both people compare. No server takes part. Before a vault accepts money, the core compares the
deployed code, owners, modules and settings with the plan.
[`Canceller.sol`](contracts/src/Canceller.sol), the only contract written for this project, is about
twenty lines with no storage, owner or upgrade path.

[docs/architecture.md](docs/architecture.md) has the full signing sequence, and
[docs/how-it-works.md](docs/how-it-works.md) walks through every flow.

## Design decisions

| Decision | Why | What was rejected | What it costs |
| --- | --- | --- | --- |
| One Rust core for the phone and the server | Two decoders would drift apart, and the gap is where a trick fits | Repeating the logic in TypeScript | An FFI boundary and builds for each platform |
| The signing sheet is native, with its text compiled in | The sheet has to stay honest when the JavaScript bundle is not | A React Native sheet, or text passed in at run time | Every sheet exists in Compose and in SwiftUI |
| Server answers are signed, not only sent over TLS | TLS proves who the server is. It does not stop an old or swapped answer | Trusting the connection | A key to pin and rotate |
| No accounts or device identity | Any identity is a way to link a person to addresses | Tokens or device keys for rate limits | Abuse control rests on IP buckets and proof of work |
| One public alert feed, matched on the phone | A server that stores watch lists can leak them | Per-user alerts | Each phone downloads flags it does not need |
| A Safe with a delay and a small canceller | Widely used contracts carry the money. The new code can only cancel | A custom vault contract | Three contracts to verify, and a guardian to find |
| Phones exchange raw transaction fields, never hashes | A guardian who signs a hash signs blind | A server mailbox or a hash in a QR code | Larger codes, up to four parts |
| Two slots exist from the first launch | Creating the second one later would leave a trace | Adding a second store on demand | Twice the storage and derivation work |

Each has a [decision record](docs/decisions/README.md) with context, consequences and the other
options.

## When something fails

| Situation | What happens |
| --- | --- |
| The backend is down | Balances and sends still work through the nodes. The sheet says the check could not be done |
| The simulation fails or times out | The result counts as unknown, which is a warning, never as safe |
| The two nodes disagree on the nonce | Signing waits and the app says why |
| A verdict expires while the sheet is open | The signature is refused, and the request has to be reviewed again |
| A proxy changes after signing | The transaction is not sent |
| The watcher falls behind | The app shows how far, per chain |
| Native code panics | The panic is caught at the boundary and nothing is signed |
| The guardian's phone and words are lost | The owner can still withdraw through the delay. Nobody can stop it, and the guardian cannot be replaced |

## Security

Rules that no change may weaken:

1. Private keys and recovery words never leave the device.
2. The backend cannot move funds.
3. An unverifiable server answer counts as unavailable, never as safe.
4. When the app is unsure, signing gets harder, and it says why.
5. What is shown is what is signed.
6. Amounts are integers from end to end, and the nonce comes from the chain.

**What the internal audits found.** The first covered the vault, guardian and alert work. It failed the
release gate with four high findings, all in the alert channel:

- junk events could wake every phone until the system muted the app;
- a drain staged with about 20 dollars could mark a major token as hacked for everyone holding it;
- the same trick worked again through Permit2, found while re-checking the fix;
- cheap registrations could push real vaults off the watch list.

None could move funds, but each could make a real warning arrive late, get lost or be ignored. The
second audit covered the whole codebase after the interface was rebuilt. It found nothing critical or
high, and the review of its fixes raised one more high finding. All five are closed.

[Security testing](docs/security-testing.md) lists about 70 attacks with the result and the test that
proves each, the findings with their fixes, and what has not been tested. The
[threat model](THREAT_MODEL.md) has every threat, its status and the risks accepted on purpose.
Report a vulnerability through [SECURITY.md](SECURITY.md).

## Testing

| Layer | What it is for |
| --- | --- |
| Unit | Rust, Jest, Kotlin and Swift. Decoders, policy, formatting, every component state |
| Property | `proptest` and `fast-check`. Parsers never panic, amounts never lose a digit, sealed data never opens with another key |
| Attack fixtures | [Plain JSON files](fixtures/attacks/README.md) read by the Rust and the app tests, so both sides must agree on a verdict |
| Simulation | Recorded chain state replayed in `revm`. A read outside the recording fails the test instead of returning zero |
| Integration | The API against real Postgres and Redis in containers, including a search of its logs for addresses and tokens |
| Contracts | The canceller under invariant tests, and the vault run against the real Safe and Delay code. The Safe code is rebuilt from source and compared byte for byte |
| Fuzzing | `cargo fuzz`, one minute per target on pull requests that touch the core, longer every week |
| Mutation | `just mutants` for Rust and `just mutation` for the app. Slow, so run locally |
| End to end | Maestro flows with a test site (`just e2e`): onboarding, backup, lockout, send, signing, vaults, guardian, second password |

Apart from the end-to-end flows, no test uses a live network, a sleep or unseeded randomness.

CI runs the same `just check` as a developer does: formatting, lint, types, tests, contracts, query
check and dependency audits. It also builds the Android release, scans the package for development
keys, and starts it on an emulator.

## Performance

Measured in December 2026. These are benchmarks on a development machine and an emulator, not
readings from phones in use.

| What | Target | Measured |
| --- | --- | --- |
| Simulating a request on all its blocks, compute only | under 1.5 s with network | 0.03 to 0.15 ms at the median |
| The same with 30 ms for every state read | under 1.5 s | 91 to 367 ms |
| From an on-chain event to the first push leaving the server | under 60 s | 4.0 to 5.8 s |
| Android cold start to the first frame, release build | none set | 413 to 499 ms |

Network time dominates a simulation. The backend asks the node which state a transaction touches and
reads it up front, before the run starts.

## Limits

- **Test networks only:** Sepolia, Base Sepolia, Arbitrum Sepolia, OP Sepolia and Polygon Amoy. Vaults
  work on Base Sepolia. A mainnet mode exists behind a switch in Settings; do not use it with real
  funds.
- **No outside audit, and no published release.** Vigil is not meant to hold real funds.
- **iOS** is tested with unit tests and on simulators. Face ID, Secure Enclave prompts, the camera
  permission and pairing two phones have not been run on a physical iPhone. Push is not set up there,
  so alerts arrive about 20 seconds later, by polling.
- **A new scam that looks ordinary** gets a warning, not a block.
- **IP addresses** are visible to whoever runs the server or a node. The server does not log them.

## Reading the code

| To see | Start at |
| --- | --- |
| How a request is judged | [`policy/evaluate.rs`](crates/core/src/policy/evaluate.rs) |
| How a confirmation is tied to the bytes | [`signing/gate.rs`](crates/core/src/signing/gate.rs) |
| How a server answer is verified | [`signed_response.rs`](crates/core/src/signed_response.rs) |
| How keys are sealed and unlocked | [`keys/provision.rs`](crates/core/src/keys/provision.rs), [`keys/kdf.rs`](crates/core/src/keys/kdf.rs) |
| How contracts that detect a simulation are caught | [`simulator/src/guard.rs`](crates/simulator/src/guard.rs) |
| How a drain is told from normal traffic | [`watcher/src/burst.rs`](crates/watcher/src/burst.rs) |
| How two phones pair | [`core/src/pairing`](crates/core/src/pairing) |

| Path | What |
| --- | --- |
| `apps/mobile` | Expo app, the native signer module, end-to-end flows |
| `crates/core`, `crates/core-ffi` | The core, and the thin uniffi layer that exposes it |
| `crates/api` | HTTP API, answer signing, request protection, migrations, the `vigil-watcher` binary |
| `crates/simulator`, `crates/risk`, `crates/watcher` | Simulation, risk rules, monitoring |
| `crates/pads` | Deploys the inert vaults that make vault traffic look the same for everyone |
| `contracts` | The canceller, and tests against the real Safe and Delay code |
| `fixtures/attacks`, `fuzz` | Shared attack inputs and fuzz targets |
| `design-system`, `docs` | Tokens and components, and the documents below |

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

## Documentation

| Document | What is in it |
| --- | --- |
| [Architecture](docs/architecture.md) | Components, storage, the full signing sequence, alerts, the vault on chain |
| [How it works](docs/how-it-works.md) | Every flow, step by step |
| [Security testing](docs/security-testing.md) | Attacks, results, audit findings, gaps |
| [Threat model](THREAT_MODEL.md) | Assets, adversaries, mitigations, accepted risks |
| [Decision records](docs/decisions/README.md) | Why it is built this way, and what was rejected |
| [API and FFI contracts](docs/api/contracts.md) | Exact formats and signatures |
| [Development](docs/development.md) | Running the backend, the watcher and a local app |
| [Working agreement](AGENTS.md) | The rules every change follows |

## License

[MIT](LICENSE). Third-party data and its licence are listed in [NOTICE](NOTICE).
