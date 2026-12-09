# Safe smart account, v1.4.1

Vendored source of the Safe contracts the vault is built on.

| | |
| --- | --- |
| Upstream | https://github.com/safe-global/safe-smart-account |
| Tag | `v1.4.1` |
| Commit | `bf943f80fec5ac647159d26161446ac5d716a294` |
| Licence | LGPL-3.0-only, see `LICENSE` |

What is here: `Safe.sol` and everything it imports, plus `proxies/`, `libraries/` and `handler/`.
The examples, the accessors, `SafeL2` and the upstream tests are left out. Every file is
byte-for-byte the upstream file at that commit; do not edit them, replace them from a new tag.

The deployments on Base Sepolia and Base were compiled by Safe with solc 0.7.6. This repository
compiles with its own pinned 0.8.26, so the bytecode differs. The sources are used for the typed
interfaces of the tests and for one check: the dispatcher of the code on chain exposes the same
functions as these sources (`test/vault/PinnedCode.t.sol`). The code the tests run is the code
read from the chains, in `fixtures/pinned-code.json`.
