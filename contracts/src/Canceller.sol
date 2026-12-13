// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

interface ISafe {
    function execTransactionFromModule(address to, uint256 value, bytes calldata data, uint8 operation)
        external
        returns (bool success);
}

interface IDelay {
    function setTxNonce(uint256 nonce) external;
}

/// Lets the guardian, and nobody else, skip queued withdrawals of one vault.
///
/// It is enabled as a module on the vault's Safe, so its safety is its size: the target,
/// value, selector and operation of the one call it can make are fixed, and it has no
/// storage, owner, upgrade path, payable function or fallback.
contract Canceller {
    error NotGuardian();
    error CallFailed();

    address private immutable SAFE;
    address private immutable DELAY;
    address private immutable GUARDIAN;

    constructor(address safe, address delay, address guardian) {
        SAFE = safe;
        DELAY = delay;
        GUARDIAN = guardian;
    }

    /// Moves the Delay's `txNonce` to `newTxNonce`, which cancels that item and every earlier
    /// one. The Delay itself refuses a value that is not above `txNonce` or is above `queueNonce`.
    function cancel(uint256 newTxNonce) external {
        if (msg.sender != GUARDIAN) revert NotGuardian();
        bool success = ISafe(SAFE).execTransactionFromModule(DELAY, 0, abi.encodeCall(IDelay.setTxNonce, (newTxNonce)), 0);
        // The Safe reports a reverted inner call as false rather than reverting itself.
        if (!success) revert CallFailed();
    }
}
