// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultFork, Call, ISafeView, IDelayView} from "./support/VaultFork.sol";

/// A vault from creation to guardian replacement, with the calldata the core builds, against the
/// pinned Safe, Delay and factories, for both cooldowns the app offers.
contract LifecycleTest is VaultFork {
    function setUp() public {
        setUpFork();
    }

    function test_lifecycleWith24HourCooldown() public {
        lifecycle(0);
    }

    function test_lifecycleWith48HourCooldown() public {
        lifecycle(1);
    }

    function lifecycle(uint256 index) internal {
        uint256 setupGas = createVault(index);
        assertTrue(setupGas < vm.parseJsonUint(fx, vaultKey(index, "gas_limit")), "setup exceeds its gas limit");
        assertConfigured();
        writeSnapshot(vaultKey(index, "read_calls"), string.concat("setup-", digit(index)));

        stepCancel();
        stepExecute();
        stepRelease();
        replaceGuardian();
    }

    function assertConfigured() internal view {
        ISafeView s = ISafeView(safe);
        assertEq(s.getThreshold(), 2, "threshold");
        address[] memory owners = s.getOwners();
        address[] memory expectedOwners = vm.parseJsonAddressArray(fx, vaultKey(vaultIndex, "lifecycle.owners"));
        assertEq(owners.length, 2, "owner count");
        assertEq(owners[0], expectedOwners[0], "the core assumes the guardian is listed first");
        assertEq(owners[1], expectedOwners[1], "the core assumes the owner is listed last");
        assertEq(owners[0], guardian, "guardian owns the vault");
        assertTrue(s.isOwner(owner), "owner owns the vault");

        address[] memory modules = moduleList(safe);
        address[] memory expectedModules = vm.parseJsonAddressArray(fx, vaultKey(vaultIndex, "lifecycle.modules"));
        assertEq(modules.length, 2, "module count");
        assertEq(modules[0], expectedModules[0], "the core assumes the canceller is listed first");
        assertEq(modules[1], expectedModules[1], "the core assumes the delay is listed last");
        assertEq(modules[0], canceller, "canceller is a module");
        assertEq(modules[1], delay, "delay is a module");

        IDelayView d = IDelayView(delay);
        assertEq(d.owner(), safe, "delay owner");
        assertEq(d.avatar(), safe, "delay avatar");
        assertEq(d.target(), safe, "delay target");
        assertEq(d.txCooldown(), cooldown, "cooldown");
        assertEq(d.txExpiration(), vm.parseJsonUint(fx, vaultKey(vaultIndex, "expiration_secs")), "expiration");
        (address[] memory delayModules,) = d.getModulesPaginated(SENTINEL, 10);
        assertEq(delayModules.length, 1, "only the owner queues");
        assertEq(delayModules[0], owner, "the owner is the delay's one module");

        assertEq(
            keccak256(canceller.code),
            keccak256(vm.parseJsonBytes(fx, vaultKey(vaultIndex, "canceller_runtime"))),
            "canceller runtime"
        );
    }

    function replaceGuardian() internal {
        address oldCanceller = canceller;
        Call memory exec = readCall(string.concat(".vaults[", digit(vaultIndex), "].lifecycle.replacement.tx.exec"));
        assertEq(ISafeView(safe).nonce(), 2, "the replacement is built for nonce 2");
        mustSend(exec);

        ISafeView s = ISafeView(safe);
        assertEq(s.nonce(), 3, "the replacement ran");
        assertTrue(!s.isOwner(guardian), "the old guardian is no longer an owner");
        assertTrue(s.isOwner(nextGuardian), "the new guardian is an owner");
        assertTrue(s.isOwner(owner), "the owner stays");
        assertEq(s.getThreshold(), 2, "threshold stays");
        assertTrue(!s.isModuleEnabled(oldCanceller), "the old canceller is disabled");
        address newCanceller = vm.parseJsonAddress(fx, vaultKey(vaultIndex, "lifecycle.replacement.new_canceller"));
        assertTrue(s.isModuleEnabled(newCanceller), "the new canceller is enabled");
        assertTrue(s.isModuleEnabled(delay), "the delay stays");
        assertEq(moduleList(safe).length, 2, "two modules");
        assertEq(
            keccak256(newCanceller.code),
            keccak256(vm.parseJsonBytes(fx, vaultKey(vaultIndex, "lifecycle.replacement.new_canceller_runtime"))),
            "new canceller runtime"
        );
        writeSnapshot(
            vaultKey(vaultIndex, "lifecycle.replacement.read_calls"), string.concat("replaced-", digit(vaultIndex))
        );

        // The next withdrawal is stopped by the new guardian, and only by it.
        mustSend(lifecycleCall("queue_d"));
        (uint256 txNonce, uint256 queueNonce) = nonceOf();
        assertEq(queueNonce, txNonce + 1, "one item waits");
        expectFail(lifecycleCall("cancel_d_old"), "GS104");
        Call memory wrongCaller = lifecycleCall("cancel_d_new");
        wrongCaller.from = guardian;
        expectFailWith(wrongCaller, abi.encodeWithSignature("NotGuardian()"));
        mustSend(lifecycleCall("cancel_d_new"));
        (txNonce,) = nonceOf();
        assertEq(txNonce, 4, "the new guardian cancelled");
    }

    function test_aWithdrawalPastItsExpiryCannotRunAndIsSkipped() public {
        createVault(0);
        deposit(10 ether);
        mustSend(lifecycleCall("queue_a"));
        uint256 queuedAt = block.timestamp;
        uint256 expiration = IDelayView(delay).txExpiration();
        vm.warp(queuedAt + cooldown + expiration + 1);
        expectFail(lifecycleCall("execute_b"), "Transaction expired");
        mustSend(lifecycleCall("skip_expired"));
        (uint256 txNonce, uint256 queueNonce) = nonceOf();
        assertEq(txNonce, queueNonce, "the expired item was skipped");
        assertEq(stranger.balance, 0, "nothing was paid out");
    }

    function test_theSetupFundsTheGuardianAndCannotBeRepeated() public {
        createVault(0);
        assertEq(guardian.balance, vm.parseJsonUint(fx, vaultKey(0, "gas_reserve")), "gas reserve");
        // The addresses are fixed by the salt, so a second creation collides instead of making a
        // second vault.
        expectFailAny(readCall(".vaults[0].setup"));
        assertEq(ISafeView(safe).nonce(), 1, "the vault is as the first setup left it");
    }

    function test_anEarlyReleaseNeedsBothSignaturesAndCannotBeReplayed() public {
        createVault(0);
        stepCancel();
        stepExecute();
        mustSend(lifecycleCall("queue_c"));

        Call memory release = readCall(".vaults[0].lifecycle.release_c.exec");
        bytes memory args = new bytes(release.data.length - 4);
        for (uint256 i = 0; i < args.length; i++) {
            args[i] = release.data[i + 4];
        }
        (
            address to,
            uint256 value,
            bytes memory data,
            uint8 operation,
            uint256 safeTxGas,
            uint256 baseGas,
            uint256 gasPrice,
            address gasToken,
            address refundReceiver,
            bytes memory signatures
        ) = abi.decode(args, (address, uint256, bytes, uint8, uint256, uint256, uint256, address, address, bytes));
        assertEq(signatures.length, 130, "two signatures");
        bytes memory one = new bytes(65);
        for (uint256 i = 0; i < 65; i++) {
            one[i] = signatures[i];
        }
        Call memory single = Call(release.from, release.to, release.value, "");
        single.data = abi.encodeWithSignature(
            "execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)",
            to,
            value,
            data,
            operation,
            safeTxGas,
            baseGas,
            gasPrice,
            gasToken,
            refundReceiver,
            one
        );
        expectFail(single, "GS020");

        mustSend(release);
        // The signatures cover the Safe nonce, so the same call a second time recovers other
        // addresses and is refused.
        expectFailAny(release);
    }
}
