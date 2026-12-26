// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultFork, Call, ISafeView, IDelayView} from "./support/VaultFork.sol";

/// The inert pad vaults that fill every vault slot a persona does not use, as the core derives them.
/// A throwaway deployer creates each Safe as its only owner, then one Safe transaction enables the
/// Delay and swaps the deployer for the burn address, after which nobody can sign for the Safe.
contract PadVaultsTest is VaultFork {
    uint256 internal constant PADS = 12;
    uint256 internal constant PAD_COOLDOWN = 86_400;

    address internal burn;
    address internal deployer;

    function setUp() public {
        setUpFork();
        burn = vm.parseJsonAddress(fx, ".pad_owner");
        deployer = vm.parseJsonAddress(fx, ".pad_deployer");
    }

    function padKey(uint256 i, string memory field) internal pure returns (string memory) {
        return string.concat(".pads[", digit(i), "].", field);
    }

    /// The deployer signs its own handover by calling the Safe: a signature that names the
    /// caller as the approver needs no key, and is the same path the real deployer's key takes.
    function handoverCall(uint256 i) internal view returns (Call memory) {
        bytes memory signature = abi.encodePacked(bytes32(uint256(uint160(deployer))), bytes32(0), uint8(1));
        bytes memory data = abi.encodeWithSignature(
            "execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)",
            vm.parseJsonAddress(fx, padKey(i, "handover.to")),
            vm.parseJsonUint(fx, padKey(i, "handover.value")),
            vm.parseJsonBytes(fx, padKey(i, "handover.data")),
            uint8(vm.parseJsonUint(fx, padKey(i, "handover.operation"))),
            0,
            0,
            0,
            address(0),
            address(0),
            signature
        );
        return Call(deployer, vm.parseJsonAddress(fx, padKey(i, "safe")), 0, data);
    }

    function stepCall(uint256 i, uint256 step) internal view returns (Call memory) {
        string memory key = string.concat(padKey(i, "steps"), "[", digit(step), "]");
        return Call(
            deployer,
            vm.parseJsonAddress(fx, string.concat(key, ".to")),
            vm.parseJsonUint(fx, string.concat(key, ".value")),
            vm.parseJsonBytes(fx, string.concat(key, ".data"))
        );
    }

    function deployPads() internal {
        for (uint256 i = 0; i < PADS; i++) {
            assertTrue(vm.parseJsonAddress(fx, padKey(i, "safe")).code.length == 0, "not yet deployed");
            mustSend(stepCall(i, 0));
            mustSend(stepCall(i, 1));
            assertTrue(vm.parseJsonAddress(fx, padKey(i, "safe")).code.length > 0, "Safe at the core's address");
            assertTrue(vm.parseJsonAddress(fx, padKey(i, "delay")).code.length > 0, "Delay at the core's address");
            ISafeView s = ISafeView(vm.parseJsonAddress(fx, padKey(i, "safe")));
            assertTrue(s.isOwner(deployer), "the deployer owns it until the handover");
            mustSend(handoverCall(i));
        }
    }

    function test_everyPadLandsWhereTheCorePredictedAndOnlyOnce() public {
        deployPads();
        for (uint256 i = 0; i < PADS; i++) {
            for (uint256 j = 0; j < i; j++) {
                assertTrue(
                    vm.parseJsonAddress(fx, padKey(i, "safe")) != vm.parseJsonAddress(fx, padKey(j, "safe")),
                    "distinct Safes"
                );
                assertTrue(
                    vm.parseJsonAddress(fx, padKey(i, "delay")) != vm.parseJsonAddress(fx, padKey(j, "delay")),
                    "distinct Delays"
                );
            }
        }
        // A pad exists once: deploying it again collides. A failed create burns all the gas it is
        // given, so one pad stands for the rest.
        expectFailAny(stepCall(0, 0));
        expectFailAny(stepCall(0, 1));
    }

    function test_aHandedOverPadSafeHasTheBurnAddressAsItsOnlyOwner() public {
        deployPads();
        for (uint256 i = 0; i < PADS; i++) {
            address padSafe = vm.parseJsonAddress(fx, padKey(i, "safe"));
            address padDelay = vm.parseJsonAddress(fx, padKey(i, "delay"));
            ISafeView s = ISafeView(padSafe);
            address[] memory owners = s.getOwners();
            assertEq(owners.length, 1, "one owner");
            assertEq(owners[0], burn, "the owner is the burn address");
            assertTrue(!s.isOwner(deployer), "the deployer is gone");
            assertEq(s.getThreshold(), 1, "threshold");
            address[] memory modules = moduleList(padSafe);
            assertEq(modules.length, 1, "one module");
            assertEq(modules[0], padDelay, "the Delay is the only module");
            assertEq(keccak256(padSafe.code), vm.parseJsonBytes32(fx, ".pins.SAFE_PROXY_RUNTIME_HASH"), "proxy code");
            assertEq(address(uint160(uint256(vm.load(padSafe, bytes32(0))))), pin("SAFE_SINGLETON"), "singleton");
        }
    }

    function test_aPadDelayIsConfiguredLikeAVaultAndHoldsNothing() public {
        deployPads();
        for (uint256 i = 0; i < PADS; i++) {
            address padSafe = vm.parseJsonAddress(fx, padKey(i, "safe"));
            IDelayView d = IDelayView(vm.parseJsonAddress(fx, padKey(i, "delay")));
            assertEq(d.owner(), padSafe, "owned by its Safe");
            assertEq(d.avatar(), padSafe, "avatar");
            assertEq(d.target(), padSafe, "target");
            assertEq(d.txCooldown(), PAD_COOLDOWN, "cooldown");
            (address[] memory queuers,) = d.getModulesPaginated(SENTINEL, 10);
            assertEq(queuers.length, 0, "no module may queue on a pad Delay");
            assertEq(d.queueNonce(), 0, "nothing is queued");
        }
    }

    function test_nobodyCanMoveOrQueueWhatIsSentToAPad() public {
        deployPads();
        for (uint256 i = 0; i < PADS; i++) {
            address padSafe = vm.parseJsonAddress(fx, padKey(i, "safe"));
            address padDelay = vm.parseJsonAddress(fx, padKey(i, "delay"));
            vm.deal(padSafe, 1 ether);
            // The Delay is an enabled module but has nothing queued, and nobody can queue.
            expectFail(Call(stranger, padDelay, 0, moduleCall()), "Module not authorized");
            expectFail(Call(burn, padDelay, 0, moduleCall()), "Module not authorized");
            expectFail(Call(deployer, padDelay, 0, moduleCall()), "Module not authorized");
            expectFail(
                Call(
                    stranger,
                    padDelay,
                    0,
                    abi.encodeWithSignature("executeNextTx(address,uint256,bytes,uint8)", stranger, 1 ether, "", 0)
                ),
                "Transaction queue is empty"
            );
            expectFail(Call(stranger, padSafe, 0, moduleCall()), "GS104");
            // No signature, and not the deployer's approval either: it is no longer an owner.
            expectFail(Call(stranger, padSafe, 0, execCall("")), "GS020");
            expectFail(
                Call(
                    deployer,
                    padSafe,
                    0,
                    execCall(abi.encodePacked(bytes32(uint256(uint160(deployer))), bytes32(0), uint8(1)))
                ),
                "GS026"
            );
            expectFail(Call(stranger, padSafe, 0, abi.encodeWithSignature("enableModule(address)", stranger)), "GS031");
            expectFail(
                Call(
                    stranger, padSafe, 0, abi.encodeWithSignature("addOwnerWithThreshold(address,uint256)", stranger, 1)
                ),
                "GS031"
            );
            expectFail(
                Call(stranger, padDelay, 0, abi.encodeWithSignature("setTxNonce(uint256)", 1)),
                "Ownable: caller is not the owner"
            );
            assertEq(padSafe.balance, 1 ether, "the funds stay");
        }
    }

    function moduleCall() internal view returns (bytes memory) {
        return
            abi.encodeWithSignature("execTransactionFromModule(address,uint256,bytes,uint8)", stranger, 1 ether, "", 0);
    }

    function execCall(bytes memory signature) internal view returns (bytes memory) {
        return abi.encodeWithSignature(
            "execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)",
            stranger,
            1 ether,
            "",
            0,
            0,
            0,
            0,
            address(0),
            address(0),
            signature
        );
    }
}
