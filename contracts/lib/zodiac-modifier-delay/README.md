# Zodiac Delay modifier, v1.0.1

Vendored source of the Delay master copy the vault pins.

| | |
| --- | --- |
| Upstream | https://github.com/gnosisguild/zodiac-modifier-delay |
| `contracts/Delay.sol` | tag `v1.0.1`, commit `f61afaf45e38ea37378440ed63d2bd4c163dd8dc` |
| `deps/` and `mastercopy.json` | the compiler input and the creation code recorded for version 1.0.1 in `mastercopies.json` at commit `11f633594bbf1ef4b30e11d053f753c7a5834468` |
| Licence | LGPL-3.0, see `LICENSE`; the OpenZeppelin files under `deps/` are MIT, as their headers say |

`Delay.sol` is the upstream file. Its imports come from npm packages the upstream repository does
not contain, so `deps/` holds those exact sources as the upstream build recorded them
(`@gnosis.pm/zodiac`, `@gnosis.pm/safe-contracts`, `@openzeppelin/contracts-upgradeable`).

`mastercopy.json` holds the creation code and the constructor arguments of the master copy
deployed at `0xd54895B1121A2eE3f37b502F507631FA1331BED6` (solc 0.8.0, optimiser off). The tests
derive that address from it with CREATE2 and run the code to check it against the chain.
