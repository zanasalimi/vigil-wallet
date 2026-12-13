# Safe smart account, v1.4.1

Vendored source of the Safe contracts the vault is built on.

| | |
| --- | --- |
| Upstream | https://github.com/safe-global/safe-smart-account |
| Tag | `v1.4.1` |
| Commit | `bf943f80fec5ac647159d26161446ac5d716a294` |
| Licence | LGPL-3.0-only, see `LICENSE` |

What is here: `Safe.sol`, `SafeL2.sol` and everything they import, plus `proxies/`, `libraries/`
and `handler/`. The pinned singleton is `SafeL2`. The examples, the accessors and the upstream
tests are left out. Every file is
byte-for-byte the upstream file at that commit; do not edit them, replace them from a new tag.

The deployments on Base Sepolia and Base were compiled by Safe with solc 0.7.6 and no optimiser.
`scripts/safe-rebuild.mjs` rebuilds `SafeL2`, `SafeProxyFactory`, `CompatibilityFallbackHandler`
and `MultiSendCallOnly` from these files that way and compares the runtime code with the code on
chain: it is identical except for the 32-byte metadata hash in each compiler trailer. The tests
themselves run the code read from the chains (`fixtures/pinned-code.json`) and use the sources,
compiled with this repository's 0.8.26, for typed interfaces and a function-selector check.
