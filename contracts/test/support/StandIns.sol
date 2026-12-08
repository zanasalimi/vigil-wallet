// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// Records every module call so tests can state exactly what reached the Safe.
struct Recorded {
    address module;
    address to;
    uint256 value;
    bytes data;
    uint8 operation;
}

/// A Safe reduced to what the canceller touches: enabled modules and `execTransactionFromModule`.
contract SafeStandIn {
    mapping(address => bool) public modules;
    Recorded[] internal log;
    bool public failCalls;

    function enableModule(address module) external {
        modules[module] = true;
    }

    function setFailCalls(bool fail) external {
        failCalls = fail;
    }

    function recordedCount() external view returns (uint256) {
        return log.length;
    }

    function recorded(uint256 index) external view returns (Recorded memory) {
        return log[index];
    }

    function execTransactionFromModule(address to, uint256 value, bytes calldata data, uint8 operation)
        external
        returns (bool success)
    {
        require(modules[msg.sender], "GS104");
        log.push(Recorded(msg.sender, to, value, data, operation));
        if (failCalls || operation != 0) return false;
        (success,) = to.call{value: value}(data);
    }

    receive() external payable {}
}

/// A Delay with the rules the canceller relies on: only the owner moves `txNonce`, and only
/// to a value above it and not above `queueNonce`; queued items run after the cooldown.
contract DelayStandIn {
    address public owner;
    uint256 public txNonce;
    uint256 public queueNonce;
    uint256 public cooldown;
    mapping(address => bool) public enabledModules;
    mapping(uint256 => bytes32) public txHash;
    mapping(uint256 => uint256) public createdAt;

    constructor(address owner_, uint256 cooldown_) {
        owner = owner_;
        cooldown = cooldown_;
    }

    function enableModule(address module) external {
        require(msg.sender == owner, "owner");
        enabledModules[module] = true;
    }

    function setTxNonce(uint256 nonce) external {
        require(msg.sender == owner, "owner");
        require(nonce > txNonce, "New nonce must be higher than current txNonce");
        require(nonce <= queueNonce, "Cannot set nonce beyond queueNonce");
        txNonce = nonce;
    }

    function execTransactionFromModule(address to, uint256 value, bytes calldata data, uint8 operation)
        external
        returns (bool)
    {
        require(enabledModules[msg.sender], "module");
        txHash[queueNonce] = keccak256(abi.encode(to, value, data, operation));
        createdAt[queueNonce] = block.timestamp;
        queueNonce++;
        return true;
    }

    function executeNextTx(address to, uint256 value, bytes calldata data, uint8 operation) external {
        require(txNonce != queueNonce, "Transaction queue is empty");
        require(block.timestamp - createdAt[txNonce] >= cooldown, "Transaction is still in cooldown");
        require(txHash[txNonce] == keccak256(abi.encode(to, value, data, operation)), "Transaction hashes do not match");
        txNonce++;
        (bool ok,) = owner.call(
            abi.encodeWithSignature("execTransactionFromModule(address,uint256,bytes,uint8)", to, value, data, operation)
        );
        require(ok, "Module transaction failed");
    }
}

/// Anything that can receive a withdrawal.
contract Sink {
    receive() external payable {}
}
