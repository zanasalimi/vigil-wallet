# Architecture

How Vigil is put together, and the flow that matters most: signing a dapp request. The vault,
the alert pipeline on the phone and the checks that the duress wallet cannot be told from the
real one are still being built and are listed at the end. The reasons behind each choice are in the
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
      signer["Native signer module, Kotlin and Swift<br/>PIN pad, attempt counter, signing sheet,<br/>trust anchor, sealed storage"]
      core["Rust core, vigil-core through core-ffi<br/>decoders, policy, response verification,<br/>key derivation, signing"]
      hw["Android Keystore, StrongBox where present<br/>iOS Secure Enclave"]
    end
    ui -- "request, context,<br/>signed verdicts" --> signer
    signer -- "prepare, sign" --> core
    core -- "PIN key binding, callback" --> signer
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
  provider["Backend RPC provider"]

  ui -- "nonce, fees, code, broadcast" --> rpcs
  ui -- "anonymous request,<br/>nonce, proof of work" --> api
  api -- "signed envelope" --> ui
  api --> provider
  watcher --> provider
```

The line that matters runs between JavaScript and the native module. JavaScript draws most of
the app and orchestrates requests, but it never holds the seed, a private key, a PIN or the
pinned server key, and nothing it passes in can lower a verdict. The TypeScript bindings are
generated from a build of `core-ffi` without the secret-handling functions, and a test on the
generated code fails if any of them appear.

What each side stores:

| Where | Holds |
| --- | --- |
| Device secure hardware | Non-extractable keys that bind every PIN guess to this phone, confirm user presence, and wrap everything written to storage |
| Wallet slot | Sealed under Argon2id of the PIN combined with a hardware key |
| Wallet store | An encrypted store for the wallet's addresses, approvals, WalletConnect sessions and contacts |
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
  JS->>JS: check session, method and chain
  JS->>JS: user states intent: send, swap, approve, sign in, not sure
  JS->>RPC: pending nonce from two endpoints, fees, head
  JS->>API: POST /v1/simulate, anonymous, with proof of work
  API->>API: run in revm at the next block and fifty blocks later
  API-->>JS: signed verdict naming the digest, chain and block
  JS->>RPC: proxy implementations, code at each spender from two endpoints
  JS->>API: GET /v1/risk for each spender, recipient and contract
  API-->>JS: signed risk verdicts
  JS->>Native: request signature with verdicts and context
  Native->>Core: prepare
  Core->>Core: decode the exact bytes, verify every verdict against the pinned key,<br/>apply policy, compare intent
  Core-->>Native: summary, outcome, confirm digest
  Native->>Native: native sheet: tap if safe, hold if caution, no confirm if blocked
  Native->>Native: presence key signs the confirm digest, or the PIN is entered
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

- **Digest binding.** The server computes the digest from the bytes it simulated, and the core
  counts a simulation only if that digest, the chain and the signer match the request being
  signed. A verdict for one transaction cannot be attached to another.
- **Freshness.** Signed answers expire within five minutes, simulations within one. The core
  measures time as the later of the phone's clock and the newest block timestamp from the
  app's own RPC reads, so setting the clock back cannot revive an old answer.
- **Combination.** The outcome is the most severe of the core's own finding and the verdicts.
  A missing, invalid or expired verdict gives "could not check". A spender without a verdict
  counts as unknown. A red verdict, a refusal or an intent mismatch removes the confirm
  control.
- **What the user confirms.** The confirm digest covers the signing digest and every field the
  sheet shows, including the intent and its comparison result. Signing refuses if anything
  changed between the sheet and the signature, such as an expired verdict or a new fee.
- **After signing.** If a proxy the simulation saw now points to a different implementation,
  the app does not broadcast.

## Not on this branch yet

- **Alerts on the phone.** The watcher already derives flags (proxy upgrades, ownership
  changes, transfer bursts, a reviewed list of hacked contracts) and the API serves them as a
  signed feed. It also accepts anonymous push tokens and registrations of vaults to watch.
  Registering the phone's token, matching the feed against the wallet's own approvals and the
  alert center are in progress.
- **The vault.** A Safe owned by the phone and a second guardian phone, with delayed
  withdrawals the guardian can cancel, is in progress.
- **Duress mode verification.** The second PIN and the decoy wallet exist. Showing that the
  decoy cannot be told from the real wallet, on both platforms and on hardware, is in progress.
