// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "./support/Test.sol";
import {SafeStandIn, DelayStandIn, Recorded} from "./support/StandIns.sol";
import {Canceller} from "../src/Canceller.sol";

/// Drives the canceller with arbitrary callers, nonces and ether.
contract Handler is Test {
    Canceller public immutable canceller;
    address public immutable guardian;
    uint256 public guardianSuccesses;
    uint256 public strangerSuccesses;
    uint256 public etherAccepted;

    constructor(Canceller canceller_, address guardian_) {
        canceller = canceller_;
        guardian = guardian_;
    }

    function cancelAs(address caller, uint256 nonce, bool asGuardian) external {
        if (asGuardian) caller = guardian;
        nonce = nonce % 10;
        vm.prank(caller);
        try canceller.cancel(nonce) {
            if (caller == guardian) guardianSuccesses++;
            else strangerSuccesses++;
        } catch {}
    }

    function sendEther(uint256 amount, bool withCall) external {
        amount = amount % 1 ether;
        vm.deal(address(this), amount);
        bool ok;
        if (withCall) (ok,) = address(canceller).call{value: amount}(abi.encodeCall(Canceller.cancel, (1)));
        else (ok,) = address(canceller).call{value: amount}("");
        if (ok) etherAccepted += amount;
    }

    function callArbitrary(bytes calldata data) external {
        (bool ok,) = address(canceller).call(data);
        if (ok && (data.length < 4 || bytes4(data[:4]) != Canceller.cancel.selector)) strangerSuccesses++;
    }
}

contract CancellerInvariantTest is Test {
    address internal constant GUARDIAN = address(0xA11CE);

    SafeStandIn internal safe;
    DelayStandIn internal delay;
    Canceller internal canceller;
    Handler internal handler;

    function setUp() public {
        safe = new SafeStandIn();
        delay = new DelayStandIn(address(safe), 1 days);
        canceller = new Canceller(address(safe), address(delay), GUARDIAN);
        safe.enableModule(address(canceller));
        safe.enableModule(address(delay));
        handler = new Handler(canceller, GUARDIAN);
        // Let the Delay accept a few nonces so guardian calls can succeed too.
        safe.enableModule(address(this));
        vm.prank(address(safe));
        delay.enableModule(address(this));
        for (uint256 i = 0; i < 8; i++) {
            delay.execTransactionFromModule(address(0xdead), 0, "", 0);
        }
    }

    /// Read by the fuzzer to pick the contracts it calls.
    function targetContracts() public view returns (address[] memory targets) {
        targets = new address[](1);
        targets[0] = address(handler);
    }

    /// No caller but the guardian ever gets a call through to the Safe.
    function invariant_onlyTheGuardianActs() public view {
        assertEq(handler.strangerSuccesses(), 0);
        assertEq(safe.recordedCount(), handler.guardianSuccesses());
    }

    /// Every call the Safe saw from the canceller is `setTxNonce` on the Delay, no value, plain call.
    function invariant_onlySetTxNonceOnTheDelay() public view {
        uint256 count = safe.recordedCount();
        for (uint256 i = 0; i < count; i++) {
            Recorded memory call = safe.recorded(i);
            assertEq(call.module, address(canceller));
            assertEq(call.to, address(delay));
            assertEq(call.value, 0);
            assertEq(call.operation, 0);
            assertEq(call.data.length, 36);
            assertEq(bytes32(bytes4(call.data)), bytes32(DelayStandIn.setTxNonce.selector));
        }
    }

    /// The canceller never holds or accepts ether and the Safe never pays out through it.
    function invariant_noValueMoves() public view {
        assertEq(address(canceller).balance, 0);
        assertEq(handler.etherAccepted(), 0);
    }

    function invariant_noStorage() public view {
        for (uint256 slot = 0; slot < 8; slot++) {
            assertEq(vm.load(address(canceller), bytes32(slot)), bytes32(0));
        }
    }
}
