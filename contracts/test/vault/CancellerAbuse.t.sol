// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultFork, Call, ISafeView, IDelayView} from "./support/VaultFork.sol";

/// The canceller on a real vault, called the ways an attacker would. Its one job is to move the
/// Delay's `txNonce` for the guardian; everything else must fail and leave the vault as it was.
contract CancellerAbuseTest is VaultFork {
    function setUp() public {
        setUpFork();
        createVault(0);
        deposit(10 ether);
        mustSend(lifecycleCall("queue_a"));
    }

    function cancelCall(address from, uint256 nonce, uint256 value) internal view returns (Call memory) {
        return Call(from, canceller, value, abi.encodeWithSignature("cancel(uint256)", nonce));
    }

    function assertUntouched() internal view {
        (uint256 txNonce, uint256 queueNonce) = nonceOf();
        assertEq(txNonce, 0, "txNonce moved");
        assertEq(queueNonce, 1, "queueNonce moved");
        assertEq(safe.balance, 10 ether, "the Safe lost funds");
        assertEq(canceller.balance, 0, "the canceller holds ether");
    }

    function test_theOwnerCannotCancel() public {
        expectFailWith(cancelCall(owner, 1, 0), abi.encodeWithSignature("NotGuardian()"));
        assertUntouched();
    }

    function test_aThirdPartyCannotCancel() public {
        expectFailWith(cancelCall(stranger, 1, 0), abi.encodeWithSignature("NotGuardian()"));
        assertUntouched();
    }

    function test_theSafeTheDelayAndTheNextGuardianCannotCancel() public {
        address[3] memory callers = [safe, delay, nextGuardian];
        for (uint256 i = 0; i < callers.length; i++) {
            expectFailWith(cancelCall(callers[i], 1, 0), abi.encodeWithSignature("NotGuardian()"));
        }
        assertUntouched();
    }

    function test_theGuardianCannotSendValue() public {
        vm.deal(guardian, 1 ether);
        expectFailAny(cancelCall(guardian, 1, 1 wei));
        assertUntouched();
        // A plain transfer and an unknown selector have nowhere to land.
        expectFailAny(Call(guardian, canceller, 1 wei, ""));
        expectFailAny(Call(guardian, canceller, 0, abi.encodeWithSignature("withdraw()")));
        expectFailAny(
            Call(
                guardian,
                canceller,
                0,
                abi.encodeWithSignature(
                    "execTransactionFromModule(address,uint256,bytes,uint8)", stranger, 1 ether, "", 0
                )
            )
        );
        assertUntouched();
    }

    function test_theGuardianCannotMoveTheNonceToAValueTheDelayRefuses() public {
        // Equal to txNonce, below it, and above queueNonce: the Delay refuses and the canceller
        // reports it instead of pretending to have cancelled.
        uint256[3] memory bad = [uint256(0), uint256(2), type(uint256).max];
        for (uint256 i = 0; i < bad.length; i++) {
            expectFailWith(cancelCall(guardian, bad[i], 0), abi.encodeWithSignature("CallFailed()"));
        }
        assertUntouched();
        mustSend(cancelCall(guardian, 1, 0));
        (uint256 txNonce,) = nonceOf();
        assertEq(txNonce, 1, "the one valid cancel");
        // Nothing is left to cancel.
        expectFailWith(cancelCall(guardian, 1, 0), abi.encodeWithSignature("CallFailed()"));
    }

    function test_theGuardianCannotCallTheDelayOrTheSafeDirectly() public {
        // The guardian is an owner of the Safe, not of the Delay, and the Safe wants two
        // signatures: the cancel is the only thing its key can do alone.
        expectFail(
            Call(guardian, delay, 0, abi.encodeWithSignature("setTxNonce(uint256)", 1)),
            "Ownable: caller is not the owner"
        );
        expectFail(
            Call(
                guardian,
                delay,
                0,
                abi.encodeWithSignature(
                    "execTransactionFromModule(address,uint256,bytes,uint8)", stranger, 1 ether, "", 0
                )
            ),
            "Module not authorized"
        );
        expectFail(
            Call(
                guardian,
                safe,
                0,
                abi.encodeWithSignature(
                    "execTransactionFromModule(address,uint256,bytes,uint8)", stranger, 1 ether, "", 0
                )
            ),
            "GS104"
        );
        expectFail(
            Call(
                guardian,
                safe,
                0,
                abi.encodeWithSignature(
                    "execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)",
                    stranger,
                    10 ether,
                    "",
                    0,
                    0,
                    0,
                    0,
                    address(0),
                    address(0),
                    ""
                )
            ),
            "GS020"
        );
        assertUntouched();
    }
}
