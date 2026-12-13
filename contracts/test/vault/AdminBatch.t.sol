// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultFork, Call, ISafeView} from "./support/VaultFork.sol";

/// A guardian replacement with one more call appended: add an owner, lower the threshold or
/// enable a module. The Safe has no way to tell it from the real thing once both phones have
/// signed, so the refusal has to come from the core before either phone does. These tests pin
/// what the core says and what the chain would do if it were not asked.
contract AdminBatchTest is VaultFork {
    function setUp() public {
        setUpFork();
        createVault(0);
        stepCancel();
        stepExecute();
        stepRelease();
    }

    function attack(uint256 i, string memory field) internal pure returns (string memory) {
        return string.concat(".vaults[0].lifecycle.attacks[", digit(i), "].", field);
    }

    function test_theCoreRefusesEveryBatchThatAddsACallToTheReplacement() public view {
        string memory legit = vm.parseJsonString(fx, ".vaults[0].lifecycle.replacement.tx.hash");
        for (uint256 i = 0; i < 3; i++) {
            assertEq(vm.parseJsonUint(fx, attack(i, "nonce")), 2, "built for the same Safe nonce as the replacement");
            assertTrue(
                keccak256(bytes(vm.parseJsonString(fx, attack(i, "hash")))) != keccak256(bytes(legit)),
                "the batch has its own hash, so the replacement's ticket does not cover it"
            );
            assertEq(
                keccak256(bytes(vm.parseJsonString(fx, attack(i, "core.outcome")))),
                keccak256("blocked"),
                "the core blocks the batch"
            );
            assertTrue(!vm.parseJsonBool(fx, attack(i, "core.authorised_by_ticket")), "no ticket covers it");
            assertTrue(!vm.parseJsonBool(fx, attack(i, "core.signable")), "the batch cannot be signed");
        }
    }

    // The three tests below show why the refusal above matters: nothing on chain stops a batch
    // that both owners signed. The index is the position in the fixture's attack list.

    function test_addOwnerWouldMakeTheAttackerAnOwner() public {
        mustSend(readCall(attack(0, "exec")));
        ISafeView s = ISafeView(safe);
        assertEq(s.getOwners().length, 3, "a third owner");
        assertTrue(s.isOwner(vm.parseJsonAddress(fx, ".accounts.attacker")), "the attacker owns the vault");
    }

    function test_changeThresholdWouldLetOneOwnerMoveTheFunds() public {
        mustSend(readCall(attack(1, "exec")));
        assertEq(ISafeView(safe).getThreshold(), 1, "one signature would be enough");
    }

    function test_enableModuleWouldLetTheAttackerSkipTheDelay() public {
        mustSend(readCall(attack(2, "exec")));
        assertTrue(
            ISafeView(safe).isModuleEnabled(vm.parseJsonAddress(fx, ".accounts.attacker")), "the attacker is a module"
        );
    }
}
