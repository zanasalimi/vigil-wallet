# Development

How to run the backend and a development build of the app against each other on one machine.
Everything here is for local work only; none of it applies to a release build or a hosted server.

## A development build that trusts the local API

The app accepts a signed answer only from a server key it pins. No build pins a production key
yet, and development builds pin exactly one: the committed development server key, whose seed
is in `crates/core/src/signed_response.rs`. A server signed with a key from
`vigil-api key generate` is therefore trusted by no build, and every signed answer it gives
reads as unavailable.

That seed is public test material, like the well-known test mnemonics. Anyone can sign with
it, so it is only for a local server and a development build on your own machine:

- Release builds do not pin it and refuse it as a custom server key.
- `just release-gate`, part of `just check`, fails when the release configuration enables the
  development features or when a generated binding or native library contains the key.
- Never use it for a server anyone else's app talks to.

1. Write the development seed to the file Compose reads as the signing key. The value is the
   seed from `signed_response.rs` in unpadded base64url:

   ```sh
   mkdir -p secrets
   printf '%s\n' 'loCZ4hNu0yo1-99VB53uDsyeKcRlOBPrmoWZnc3omys' > secrets/signing.key
   ```

   `secrets/` is ignored by Git. Check the result with
   `VIGIL_SIGNING_KEY_FILE=secrets/signing.key cargo run -p vigil-api --bin vigil-api -- key show`; the key
   id must be `428e02c6bfc0ce1c`.

2. In `.env`, set `VIGIL_PUBLIC_ORIGIN=http://localhost:8080` and leave
   `EXPO_PUBLIC_VIGIL_API_URL` empty, so the server and the app agree on the origin requests
   are signed for. Also set `VIGIL_API_FEATURES=dev-key`: the server image refuses to start
   with the development key unless it was built with that feature, and logs a warning when it
   uses the key. Then start the backend with `just dev`, which rebuilds the image.

3. Build and install the app with the development features, and forward the port to the
   emulator or a USB device:

   ```sh
   VIGIL_DEV_FIXTURES=1 pnpm --filter @vigil/mobile android
   adb reverse tcp:8080 tcp:8080
   ```

4. Before `just check`, rebuild the native libraries without the development features
   (`pnpm --filter @vigil/core-ffi bindings:android`). The release gate scans the libraries
   in `apps/mobile/modules/core-ffi/android` and fails while the development key is in them.

The native libraries are debug builds unless asked otherwise. Before building the app for
release, add `--release` (`pnpm --filter @vigil/core-ffi bindings:android --release`).

### Windows notes

- The Android build can fail in CMake for `rngesturehandler` because the generated paths pass
  Windows' 260-character limit. Point Gradle at the SDK's CMake 3.31.6 by adding this line to
  `apps/mobile/android/local.properties`, which Git ignores, or enable long paths in Windows
  (the `LongPathsEnabled` registry value) and restart:

  ```properties
  cmake.dir=C:/Users/<you>/AppData/Local/Android/Sdk/cmake/3.31.6
  ```

- `adb reverse` rules live in the adb daemon, so they are lost whenever it restarts (after
  `adb kill-server`, an unplugged device or an emulator restart). Add them again for the API
  and Metro before testing: `adb reverse tcp:8080 tcp:8080` and `adb reverse tcp:8081 tcp:8081`.

The core can also trust a key the user confirms for a self-hosted backend, but the app has no
screen to confirm one yet, so every build installs only the keys it was compiled with.

## The watcher

`vigil-watcher` scans chains for flagged contracts and writes what it finds to the flag store
the API serves. It is not part of `just dev`; run it on its own:

```sh
cargo run -p vigil-api --bin vigil-watcher
```

It reads:

- `VIGIL_WATCHER_CONFIG`, required: a JSON file with the chains to scan, the burst detection
  settings, the poll and wake intervals, and optionally `hacked_list_path`.
- `ALCHEMY_API_KEY`: when set, the watcher reads live chains through Alchemy, falling back to
  each chain's `fallback_rpc_url`. A chain with `rpc_url` set reads that endpoint instead of
  Alchemy, for a plan whose `eth_getLogs` range is too small to keep up.
- `VIGIL_WATCHER_FIXTURE`: when `ALCHEMY_API_KEY` is not set, the recorded chain data to
  replay instead. Required in that case.
- `DATABASE_URL`: when set, flags go to Postgres where the API reads them; otherwise they are
  kept in memory and lost on exit.

`crates/watcher/config/watcher.json` is the configuration for the supported test networks. It needs
`ALCHEMY_API_KEY` or an `rpc_url` for each chain. To try the watcher without a provider, use this
minimal file for the recorded fixture in `crates/watcher/tests/fixtures/global.json`, which holds
chain 1 up to block 1000:

```json
{
  "chains": [
    {
      "chain_id": 1,
      "confirmations": 12,
      "block_time_secs": 12,
      "max_log_range": 2000,
      "max_blocks_per_tick": 5000,
      "start_block": 900
    }
  ],
  "burst": {
    "min_distinct_holders": 10,
    "window_secs": 600,
    "max_recipients": 3,
    "min_holder_age_secs": 1200,
    "max_tracked_pairs": 10000
  },
  "wake_interval_secs": 10,
  "poll_interval_secs": 4,
  "hacked_list_path": "crates/watcher/tests/fixtures/hacked.json"
}
```

Without `start_block` a chain with no stored cursor starts at the confirmed head, so a fixture
run would find nothing to scan. Relative paths are resolved from the working directory. Saved
as `watcher.json` outside the repository and run from its root:

```sh
VIGIL_WATCHER_CONFIG=/path/to/watcher.json \
VIGIL_WATCHER_FIXTURE=crates/watcher/tests/fixtures/global.json \
cargo run -p vigil-api --bin vigil-watcher
```

It logs one scan of blocks 900 to 988 with two new flags, then waits for new blocks until
stopped with Ctrl-C.

## Without provider keys

`just dev` starts without a provider account. Without `ALCHEMY_API_KEY` the API has no chain
backend, so every read of chain state answers `unavailable`: simulation, approvals, vault
watching and `GET /v1/risk/{chain}/{address}`, which cannot read a head block or the code at
the address. Without `COINGECKO_API_KEY` prices answer `unavailable` too. The app treats those
answers as it treats an unreachable server: signing gets harder, never easier, and the reason
is shown. The API has no fixture mode; only the watcher does.

What a signing sheet shows in this setup:

- No simulation, so the transaction is not previewed.
- No risk verdict for the call target or for any address the request pays, so every sheet that
  has one carries "Part of the check on this address could not be completed"
  (`risk_incomplete`). A permit or an approval whose spender has no verdict adds
  `spender_unknown`. This is the intended fail-closed result, not a fault.

`GET /v1/phishing-domains` needs no provider key, but it answers `unavailable` until the lists
have been loaded into the database: it never serves a list of unknown age. `just dev` does not
load them. Load the reviewed file once, with `DATABASE_URL` set as for `vigil-api migrate`:

```sh
cargo run -p vigil-api --bin vigil-api -- phishing import crates/api/data/phishing-domains.txt
```

The app does not depend on this for WalletConnect checks: it ships a bundled snapshot of the
same file and uses the endpoint only for later changes.

For a full local demo, set `ALCHEMY_API_KEY` in `.env` and use a supported testnet such as
Sepolia (chain 11155111). Simulation, approvals and risk verdicts then work against live chain
state. Set `COINGECKO_API_KEY` as well if you want fiat prices.

Set `ETHERSCAN_API_KEY` (a free key is enough) to make the first approvals scan fast on Ethereum,
Arbitrum, Polygon and all supported test networks: a long history then comes from Etherscan's log
index and only the last few minutes of blocks are read through the RPC. Short ranges are always read
through the RPC. Without it those chains scan every block through the RPC, which takes hours on a
test network with a large head. Base and OP mainnet use Blockscout and need no key, but a keyless
Blockscout allows only about ten calls per window of many minutes, after which scans use the RPC
until it opens again.

## Push alerts

The watcher wakes phones through Expo's push service. Set `EXPO_ACCESS_TOKEN` for it when the Expo
project requires one. The app needs `EAS_PROJECT_ID`, and on Android a Firebase file named by
`GOOGLE_SERVICES_JSON`, when the native project is made. Without them the app reads the flag feed
while it is open, and nothing else changes. Push is not set up for iOS.

## Inert vaults

Every wallet reads four vault slots, and unused ones point at inert vaults, so having a vault does
not change the traffic. Four of them are deployed on Base Sepolia. `just pads-deploy` put them
there and is safe to run again; the recipe in the `justfile` lists what it needs.

## What CI runs

- **Main workflow, on every pull request.** `just check`: formatting, lint, type checks, tests,
  contracts, the release gate, the query data check and the dependency audits. A second job builds
  the native libraries, runs the Kotlin signer tests, builds the Android release, scans it for
  development keys and starts it on an emulator.
- **Fuzzing.** One minute per target on pull requests that touch the core, and a longer run every
  week.
- **iOS, on `main` and on pull requests that touch the app or the crates.** Builds for the
  simulator, runs the Swift tests and a subset of the flows.

No workflow runs the Android end-to-end flows. Run them locally against an emulator with
`just e2e`, as described in `apps/mobile/e2e/README.md`.
