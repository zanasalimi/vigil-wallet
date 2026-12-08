// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "./support/Test.sol";
import {SafeStandIn, DelayStandIn, Recorded} from "./support/StandIns.sol";
import {Canceller} from "../src/Canceller.sol";

interface IDelayView {
    function setTxNonce(uint256) external;
}

contract CancellerTest is Test {
    address internal constant GUARDIAN = address(0xA11CE);
    address internal constant OWNER = address(0xB0B);

    SafeStandIn internal safe;
    DelayStandIn internal delay;
    Canceller internal canceller;

    function setUp() public {
        safe = new SafeStandIn();
        delay = new DelayStandIn(address(safe), 1 days);
        canceller = new Canceller(address(safe), address(delay), GUARDIAN);
        safe.enableModule(address(canceller));
        safe.enableModule(address(delay));
        safe.enableModule(OWNER);
        vm.prank(address(safe));
        delay.enableModule(OWNER);
    }

    function test_guardianCancelsThroughTheSafe() public {
        queueWithdrawal(1 ether);
        vm.prank(GUARDIAN);
        canceller.cancel(1);
        assertEq(delay.txNonce(), 1);

        assertEq(safe.recordedCount(), 1);
        Recorded memory call = safe.recorded(0);
        assertEq(call.module, address(canceller));
        assertEq(call.to, address(delay));
        assertEq(call.value, 0);
        assertEq(call.operation, 0);
        assertEq(call.data, abi.encodeCall(IDelayView.setTxNonce, (1)));
    }

    function test_anyoneElseReverts() public {
        queueWithdrawal(1 ether);
        vm.expectRevert(Canceller.NotGuardian.selector);
        canceller.cancel(1);
        vm.prank(address(safe));
        vm.expectRevert(Canceller.NotGuardian.selector);
        canceller.cancel(1);
        vm.prank(OWNER);
        vm.expectRevert(Canceller.NotGuardian.selector);
        canceller.cancel(1);
        assertEq(safe.recordedCount(), 0);
    }

    function test_delayRefusalRevertsTheCancel() public {
        // Nothing is queued, so the Delay refuses any nonce above queueNonce (0).
        vm.prank(GUARDIAN);
        vm.expectRevert(Canceller.CallFailed.selector);
        canceller.cancel(1);
        queueWithdrawal(1 ether);
        vm.prank(GUARDIAN);
        vm.expectRevert(Canceller.CallFailed.selector);
        canceller.cancel(2);
        vm.prank(GUARDIAN);
        vm.expectRevert(Canceller.CallFailed.selector);
        canceller.cancel(0);
    }

    function test_safeFailureRevertsTheCancel() public {
        queueWithdrawal(1 ether);
        safe.setFailCalls(true);
        vm.prank(GUARDIAN);
        vm.expectRevert(Canceller.CallFailed.selector);
        canceller.cancel(1);
    }

    function test_cancelledItemCannotExecute() public {
        Sinkable memory item = queueWithdrawal(1 ether);
        vm.prank(GUARDIAN);
        canceller.cancel(1);
        vm.warp(block.timestamp + 2 days);
        vm.expectRevert();
        delay.executeNextTx(item.to, item.value, item.data, 0);
        assertEq(item.to.balance, 0);
    }

    function test_uncancelledItemExecutesAfterTheCooldown() public {
        Sinkable memory item = queueWithdrawal(1 ether);
        vm.warp(block.timestamp + 1 days);
        delay.executeNextTx(item.to, item.value, item.data, 0);
        assertEq(item.to.balance, 1 ether);
    }

    function test_cancellingAnItemCancelsTheEarlierOnes() public {
        queueWithdrawal(1 ether);
        queueWithdrawal(2 ether);
        Sinkable memory third = queueWithdrawal(3 ether);
        vm.prank(GUARDIAN);
        canceller.cancel(3);
        assertEq(delay.txNonce(), 3);
        assertEq(delay.queueNonce(), 3);
        vm.warp(block.timestamp + 2 days);
        vm.expectRevert();
        delay.executeNextTx(third.to, third.value, third.data, 0);
    }

    function test_cannotReceiveEther() public {
        vm.deal(address(this), 1 ether);
        (bool ok,) = address(canceller).call{value: 1}("");
        assertTrue(!ok);
        (ok,) = address(canceller).call{value: 1}(abi.encodeCall(Canceller.cancel, (1)));
        assertTrue(!ok);
        assertEq(address(canceller).balance, 0);
    }

    function test_unknownSelectorReverts() public {
        vm.prank(GUARDIAN);
        (bool ok,) = address(canceller).call(abi.encodeWithSignature("transferOwnership(address)", GUARDIAN));
        assertTrue(!ok);
        vm.prank(GUARDIAN);
        (ok,) = address(canceller).call("");
        assertTrue(!ok);
    }

    function test_hasNoStorage() public view {
        for (uint256 slot = 0; slot < 16; slot++) {
            assertEq(vm.load(address(canceller), bytes32(slot)), bytes32(0));
        }
    }

    function testFuzz_onlyTheGuardianCanCancel(address caller, uint256 nonce) public {
        if (caller == GUARDIAN) return;
        vm.prank(caller);
        vm.expectRevert(Canceller.NotGuardian.selector);
        canceller.cancel(nonce);
        assertEq(safe.recordedCount(), 0);
    }

    function testFuzz_guardianCallHasAFixedShape(uint256 nonce) public {
        vm.prank(GUARDIAN);
        try canceller.cancel(nonce) {} catch {}
        if (safe.recordedCount() == 0) return;
        Recorded memory call = safe.recorded(0);
        assertEq(call.to, address(delay));
        assertEq(call.value, 0);
        assertEq(call.operation, 0);
        assertEq(call.data, abi.encodeCall(IDelayView.setTxNonce, (nonce)));
    }

    struct Sinkable {
        address to;
        uint256 value;
        bytes data;
    }

    function queueWithdrawal(uint256 amount) internal returns (Sinkable memory item) {
        item.to = address(uint160(0xD00D0000 + delay.queueNonce()));
        item.value = amount;
        vm.deal(address(safe), address(safe).balance + amount);
        vm.prank(OWNER);
        // The owner phone queues through the Delay, which only enabled modules may do.
        (bool ok,) = address(delay).call(
            abi.encodeWithSignature("execTransactionFromModule(address,uint256,bytes,uint8)", item.to, item.value, item.data, 0)
        );
        require(ok, "queue");
    }
}
