# Contracts

The vault's guardian-only canceller, and the tests that run it with the real Safe and Zodiac
Delay.

```
src/                  the canceller
test/                 canceller unit and invariant tests against small stand-ins
test/vault/           the vault against the pinned Safe, Delay and factories
lib/                  vendored Safe v1.4.1 and Zodiac Delay v1.0.1 sources, with their licences
fixtures/             pinned-code.json (code of the pinned contracts) and vault-lifecycle.json
scripts/              lock.mjs (bytecode lock), pinned-code.mjs (refreshes pinned-code.json) and
                      safe-rebuild.mjs (rebuilds the Safe contracts with solc 0.7.6)
canceller.*           the bytecode lock the Rust core embeds
```

Run everything with `just contracts`. It needs Foundry at the version pinned in
`.github/workflows/ci.yml`; the compiler is pinned in `foundry.toml` and never fetched. The Safe
rebuild needs solc 0.7.6 (`~/.local/share/svm/0.7.6/solc-0.7.6`, `%APPDATA%\svm\0.7.6\solc-0.7.6` on
Windows, or `SOLC_0_7_6`); it is skipped without it locally and fails in CI.

## What the vault tests run

The tests install the runtime code of the eight pinned contracts at their pinned addresses and
replay calldata that the Rust core produced: the creation batch, queue, cancel, execute, the
two-owner release, the guardian replacement, and the extra-call batches the core must refuse.
After a creation and after a replacement, the answers to the core's verification reads are written
to `out/snapshots` and `crates/core/tests/vault_fork_verify.rs` runs `vault_verify` on them.

Nothing needs a network. The two fixtures are committed:

- `fixtures/vault-lifecycle.json` is written by `crates/core/tests/vault_fork_fixtures.rs`, which
  also fails when the file is stale. Rewrite it with `just fork-fixtures`.
- `fixtures/pinned-code.json` is the code at every address in `pins.rs`, read from Base Sepolia
  and Base, which must agree. Refresh it with `node scripts/pinned-code.mjs <rpc-url>...` and
  compare it with the chains with `just pinned-code-check`.

## Why the sources are vendored

The sources are copied in, not added as submodules. The build is offline, so nothing may be
fetched at test time; a submodule would add a checkout step to every CI job and a second way for
the pin to move. The Delay's dependencies come from npm and are not in its repository at all, so
a submodule could not even build it. A vendored copy puts the exact bytes in review, and each
directory's README names the upstream commit.

## How identity with the pinned deployments is shown

- Delay master copy: the vendored creation code and constructor arguments, deployed through the
  Zodiac factory with the recorded salt, land on `0xd548...` by CREATE2, and running that creation
  code yields the runtime code found on chain.
- Safe proxy: a proxy made by the pinned factory has the runtime hash `SAFE_PROXY_RUNTIME_HASH`,
  and the factory's `proxyCreationCode` hashes to the creation code the core embeds.
- Safe singleton (`SafeL2`), proxy factory, fallback handler, multisend: `scripts/safe-rebuild.mjs`
  rebuilds them from the vendored v1.4.1 sources with solc 0.7.6 (SHA-256 checked in CI), the
  compiler Safe used, with the optimiser off as in Safe's own build. The runtime code equals the
  code on chain except for the 32-byte IPFS hash in each metadata trailer (two in the factory,
  which embeds the proxy code). That hash covers the build tool's source paths and settings, and
  Safe's deployment build is not published, so it could not be reproduced. The code is also read
  from both chains, which must agree, and is what the tests run; they check that each contract
  exposes the same functions as the vendored source.
