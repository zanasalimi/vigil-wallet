// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultFork} from "./support/VaultFork.sol";
// Imported so the vendored sources are compiled and their artifacts can be read below.
import {SafeL2} from "safe/SafeL2.sol";
import {SafeProxyFactory} from "safe/proxies/SafeProxyFactory.sol";
import {CompatibilityFallbackHandler} from "safe/handler/CompatibilityFallbackHandler.sol";
import {MultiSendCallOnly} from "safe/libraries/MultiSendCallOnly.sol";
import {Delay} from "delay/Delay.sol";

interface IProxyFactory {
    function proxyCreationCode() external pure returns (bytes memory);
    function createProxyWithNonce(address singleton, bytes memory initializer, uint256 saltNonce)
        external
        returns (address proxy);
}

/// What ties the code the vault tests run to the deployments the app is pinned to.
///
/// The Delay master copy is rebuilt from its audited creation code and must land on the pinned
/// address. The Safe contracts are built with solc 0.7.6, which this project does not use, so the
/// tests run their code as read from the chains (identical on Base Sepolia and Base) and hold it
/// against the vendored v1.4.1 sources by function selector. `scripts/safe-rebuild.mjs` also
/// rebuilds them with solc 0.7.6 and compares the code.
contract PinnedCodeTest is VaultFork {
    function setUp() public {
        setUpFork();
    }

    function test_theFixtureCameFromBothSupportedChains() public view {
        uint256[] memory chains = vm.parseJsonUintArray(pinned, ".chains");
        assertEq(chains.length, 2, "chain count");
        assertEq(chains[0], 8453, "Base");
        assertEq(chains[1], 84532, "Base Sepolia");
    }

    function test_everyPinHasCode() public view {
        string[8] memory names = [
            "SAFE_SINGLETON",
            "SAFE_PROXY_FACTORY",
            "FALLBACK_HANDLER",
            "MULTISEND_CALL_ONLY",
            "DELAY_MASTER_COPY",
            "MODULE_PROXY_FACTORY",
            "SINGLETON_FACTORY",
            "MULTICALL3"
        ];
        for (uint256 i = 0; i < names.length; i++) {
            assertTrue(pin(names[i]).code.length > 0, names[i]);
        }
    }

    function test_theDelayMasterCopyIsBuiltFromItsAuditedCreationCode() public {
        string memory record = vm.readFile("lib/zodiac-modifier-delay/mastercopy.json");
        address factory = vm.parseJsonAddress(record, ".factory");
        bytes32 salt = vm.parseJsonBytes32(record, ".salt");
        // The constructor arguments of the mastercopy: the one-address placeholders and zeroes.
        bytes memory init = bytes.concat(
            vm.parseJsonBytes(record, ".bytecode"),
            abi.encode(address(1), address(1), address(1), uint256(0), uint256(0))
        );
        address predicted =
            address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), factory, salt, keccak256(init))))));
        assertEq(predicted, pin("DELAY_MASTER_COPY"), "the creation code lands on the pinned address");
        assertEq(predicted, vm.parseJsonAddress(record, ".address"), "the record names the pinned address");

        address built;
        assembly {
            built := create(0, add(init, 32), mload(init))
        }
        assertTrue(built != address(0), "the creation code runs");
        assertEq(
            keccak256(built.code),
            keccak256(vm.parseJsonBytes(pinned, ".pins.DELAY_MASTER_COPY.code")),
            "the code it deploys is the code on chain"
        );
    }

    function test_theSafeProxyIsTheOneTheCoreHashes() public {
        IProxyFactory factory = IProxyFactory(pin("SAFE_PROXY_FACTORY"));
        assertEq(
            keccak256(factory.proxyCreationCode()),
            vm.parseJsonBytes32(fx, ".pins.SAFE_PROXY_CREATION_CODE_HASH"),
            "creation code the core embeds"
        );
        address proxy = factory.createProxyWithNonce(pin("SAFE_SINGLETON"), "", 1);
        assertEq(
            keccak256(proxy.code),
            vm.parseJsonBytes32(fx, ".pins.SAFE_PROXY_RUNTIME_HASH"),
            "runtime hash the core checks"
        );
    }

    function test_theChainCodeExposesTheFunctionsOfTheVendoredSources() public view {
        assertSameSelectors("SafeL2.sol:SafeL2", "SAFE_SINGLETON");
        assertSameSelectors("SafeProxyFactory.sol:SafeProxyFactory", "SAFE_PROXY_FACTORY");
        assertSameSelectors("CompatibilityFallbackHandler.sol:CompatibilityFallbackHandler", "FALLBACK_HANDLER");
        assertSameSelectors("MultiSendCallOnly.sol:MultiSendCallOnly", "MULTISEND_CALL_ONLY");
        assertSameSelectors("Delay.sol:Delay", "DELAY_MASTER_COPY");
    }

    function assertSameSelectors(string memory artifact, string memory name) internal view {
        bytes memory vendored = vm.getDeployedCode(artifact);
        bytes memory onChain = pin(name).code;
        (bytes4[] memory a, uint256 an) = selectors(vendored);
        (bytes4[] memory b, uint256 bn) = selectors(onChain);
        assertTrue(an > 0, string.concat(name, ": no selectors found"));
        assertEq(an, bn, string.concat(name, ": function count"));
        for (uint256 i = 0; i < an; i++) {
            bool found;
            for (uint256 j = 0; j < bn && !found; j++) {
                found = a[i] == b[j];
            }
            assertTrue(found, string.concat(name, ": a function is missing from the chain code"));
        }
    }

    /// The selectors a contract's dispatcher compares against: `PUSH4 selector EQ`.
    function selectors(bytes memory code) internal pure returns (bytes4[] memory out, uint256 count) {
        out = new bytes4[](256);
        uint256 i = 0;
        while (i + 5 < code.length) {
            uint8 op = uint8(code[i]);
            if (op == 0x63 && uint8(code[i + 5]) == 0x14) {
                out[count++] = bytes4(code[i + 1]) | (bytes4(code[i + 2]) >> 8) | (bytes4(code[i + 3]) >> 16)
                    | (bytes4(code[i + 4]) >> 24);
            }
            // Skip the data of any PUSH so it is not read as an instruction.
            i += op >= 0x60 && op <= 0x7f ? uint256(op) - 0x5e : 1;
        }
    }
}
