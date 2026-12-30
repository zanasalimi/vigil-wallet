# Architecture

How Vigil is put together, and the flow that matters most: signing a request. Every other flow is
described in [how-it-works.md](how-it-works.md). The reasons behind each choice are in the
[decision records](decisions/README.md); what each part defends against is in the
[threat model](../THREAT_MODEL.md); exact wire formats and FFI signatures are in the
[API and FFI contracts](api/contracts.md).

## Components and trust

```mermaid
flowchart TB
  subgraph device["Phone"]
    subgraph untrusted["JavaScript: treated as possibly compromised"]
      ui["Screens, WalletConnect, RPC reads,<br/>backend requests"]
    end
    subgraph trusted["Native and Rust: the signing gate"]
      signer["Native signer module, Kotlin and Swift<br/>password field, attempt counter, signing sheet,<br/>trust anchor, sealed storage"]
      core["Rust core, vigil-core through core-ffi<br/>decoders, policy, response verification,<br/>key derivation, vault and pairing rules, signing"]
      hw["Android Keystore, StrongBox where present<br/>iOS Secure Enclave"]
    end
    ui -- "request, context,<br/>signed verdicts" --> signer
    signer -- "prepare, sign" --> core
    core -- "password key binding, callback" --> signer
    signer --- hw
    ui -. "read-only TypeScript bindings:<br/>preview, verify for display" .-> core
  end

  subgraph server["Backend: can be wrong, cannot steal"]
    api["vigil-api<br/>request checks, rate limits,<br/>Ed25519 response signing"]
    simulator["vigil-simulator<br/>revm"]
    risk["vigil-risk"]
    watcher["vigil-watcher"]
    pg[("Postgres<br/>flags, contract facts")]
    redis[("Redis<br/>nonces, rate limits, caches")]
    api --> simulator
    api --> risk
    api --> pg
    api --> redis
    watcher --> pg
  end

  rpcs["Public RPC endpoints,<br/>two per chain"]
  provider["Backend RPC provider,<br/>block explorers"]
  push["Push service"]
  guardian["Guardian's phone"]
  vault["Vault contracts<br/>Safe, Delay, canceller"]

  ui -- "nonce, fees, code, broadcast" --> rpcs
  ui -- "anonymous request,<br/>nonce, proof of work" --> api
  api -- "signed envelope" --> ui
  api --> provider
  watcher --> provider
  watcher -- "empty wake" --> push
  push -- "empty wake" --> ui
  signer <-- "signed frames, QR or text" --> guardian
  rpcs --- vault
```

The line that matters runs between JavaScript and the native module. JavaScript draws most of
the app and orchestrates requests, but it never holds the seed, a private key, a password or the
pinned server key, and nothing it passes in can lower a verdict. The TypeScript bindings are
generated from a build of `core-ffi` without the secret-handling functions, and a test on the
generated code fails if any of them appear.

What each side stores:

| Where | Holds |
| --- | --- |
| Device secure hardware | Non-extractable keys that bind every password guess to this phone, confirm user presence, and wrap everything written to storage |
| Wallet slot | Two, always both written. Sealed under Argon2id of the password combined with a hardware key |
| Wallet store | Two, of a fixed size. Addresses, approvals, WalletConnect sessions, contacts, and a native-only section with the guardian pairing and the pinned vaults |
| Backend | Public facts about contracts, the signed flag feed, a public 30-day set of vaults to watch, and anonymous push tokens (provider, token, registration day) with no link to an address |

## Signing a dapp request

A transaction requested over WalletConnect, from the request to the broadcast. Typed data and
messages follow the same path without the simulation and the broadcast.

```mermaid
sequenceDiagram
  autonumber
  participant Dapp
  participant Relay as WalletConnect relay
  participant JS as App, JavaScript
  participant RPC as RPC endpoints
  participant API as Vigil API
  participant Native as Native signer
  participant Core as Rust core

  Dapp->>Relay: eth_sendTransaction
  Relay->>JS: session request
  JS->>JS: check session, method, chain, phishing lists and rate limit
  JS->>RPC: pending nonce, fees and head from two endpoints
  JS->>JS: offer an exact amount when the approval is unlimited
  JS->>API: POST /v1/simulate, anonymous, with proof of work
  API->>API: run in revm at the next block and up to seven later ones
  API-->>JS: signed verdict naming the digest, chain and block
  JS->>RPC: proxy implementations, code at each spender from two endpoints
  JS->>API: GET /v1/risk for each spender, recipient and contract
  API-->>JS: signed risk verdicts
  JS->>Native: request signature with verdicts and context
  Native->>Core: prepare
  Core->>Core: decode the exact bytes, verify every verdict against the pinned key,<br/>apply policy, write the intent choices
  Core-->>Native: summary, outcome, choices, confirm digest
  Native->>Native: native sheet asks what the user was trying to do
  Native->>Core: compare the choice
  Core-->>Native: match, mismatch or cannot compare
  Native->>Native: hold to confirm, no control if blocked or mismatched
  Native->>Native: presence key signs the confirm digest, or the password is entered
  Native->>Core: sign with the confirmation
  Core->>Core: rebuild, require the same confirm digest,<br/>verify the confirmation, sign
  Core-->>Native: signed transaction
  Native-->>JS: signed transaction
  JS->>RPC: read proxy implementations again
  JS->>RPC: broadcast to two endpoints
  JS-->>Relay: transaction hash
  Relay-->>Dapp: result
```

Points the diagram compresses:

- **Two sources.** A different nonce from the two endpoints stops the request. Fees take the lower
  reading, and a wide spread raises a caution.
- **Intent.** The core writes the choices from the bytes: one is true, the others are not. The app
  layer cannot supply or change them. Requests the core cannot describe are acknowledged instead.

- **Digest binding.** The server computes the digest from the bytes it simulated, and the core
  counts a simulation only if that digest, the chain and the signer match the request being
  signed. A verdict for one transaction cannot be attached to another.
- **Freshness.** Signed answers expire within five minutes, simulations within one. The core
  measures time as the later of the phone's clock and the newest block timestamp from the
  app's own RPC reads, so setting the clock back cannot revive an old answer.
- **Combination.** The outcome is the most severe of the core's own finding and the verdicts.
  A missing, invalid or expired verdict gives "could not check". A spender without a verdict
  counts as unknown. A red verdict, a refusal or an intent mismatch removes the confirm
  control. Replacing a vault's guardian is the one red action with a way through: a ticket made
  by the core, the password and a three second hold.
- **What the user confirms.** The confirm digest covers the signing digest and every field the
  sheet shows, including the intent and its comparison result. Signing refuses if anything
  changed between the sheet and the signature, such as an expired verdict or a new fee.
- **After signing.** If a proxy the simulation saw now points to a different implementation,
  the app does not broadcast. Otherwise one accepted broadcast is enough, and the hash is computed
  on the phone.

## Alerts without knowing the user

The watcher writes what it finds on chain to one feed, which the API signs and serves to everyone.
The server never learns whose approvals or vaults a flag concerns.

```mermaid
sequenceDiagram
  autonumber
  participant Chain
  participant Watcher
  participant API as Vigil API
  participant Push as Push service
  participant App
  participant Core as Rust core

  Watcher->>Chain: scan logs after a few confirmations
  Watcher->>API: store the flag
  Watcher->>Push: wake, with no content
  Push->>App: wake
  App->>API: GET /v1/flags
  API-->>App: the same signed feed for every install
  App->>Core: verify, then match against this phone's approvals and vaults
  Core-->>App: match or nothing
  App->>App: one fixed notification, details after unlock
```

Wakes have hourly budgets, separate for vaults and for everything else, so junk events cannot use
up the room a vault alert needs. The app also reads the feed every 30 seconds while it is open.

## The vault on chain

```mermaid
flowchart LR
  owner["Owner's phone"]
  guard["Guardian's phone"]
  safe["Safe 1.4.1<br/>two owners, both needed"]
  delay["Zodiac Delay 1.0.1<br/>24 or 48 hours, then 7 days"]
  cancel["Canceller<br/>guardian only"]
  owner -- "queue a withdrawal, alone" --> delay
  delay -- "after the wait" --> safe
  guard -- "stop" --> cancel --> delay
  owner -- "signature" --> safe
  guard -- "signature" --> safe
```

The core builds the creation transaction and later compares the deployed code, owners, modules and
settings with the plan. The canceller is in [`contracts`](../contracts/README.md); the Safe and
Delay code is pinned by address and hash. Vaults work on Base Sepolia only.
