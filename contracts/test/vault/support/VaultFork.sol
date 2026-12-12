// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "../../support/Test.sol";

struct Call {
    address from;
    address to;
    uint256 value;
    bytes data;
}

interface ISafeView {
    function nonce() external view returns (uint256);
    function getThreshold() external view returns (uint256);
    function getOwners() external view returns (address[] memory);
    function getModulesPaginated(address start, uint256 pageSize)
        external
        view
        returns (address[] memory array, address next);
    function isModuleEnabled(address module) external view returns (bool);
    function isOwner(address owner) external view returns (bool);
}

interface IDelayView {
    function owner() external view returns (address);
    function avatar() external view returns (address);
    function target() external view returns (address);
    function txNonce() external view returns (uint256);
    function queueNonce() external view returns (uint256);
    function txCooldown() external view returns (uint256);
    function txExpiration() external view returns (uint256);
    function getModulesPaginated(address start, uint256 pageSize)
        external
        view
        returns (address[] memory array, address next);
}

/// Puts the pinned deployments at their pinned addresses and replays the calldata the Rust core
/// produced against them. Nothing here is a model of the contracts: the code under test is the
/// code on Base Sepolia and Base, and the calls are the app's.
abstract contract VaultFork is Test {
    string internal fx;
    string internal pinned;

    address internal owner;
    address internal guardian;
    address internal nextGuardian;
    address internal stranger;

    address internal safe;
    address internal delay;
    address internal canceller;
    uint256 internal cooldown;
    uint256 internal vaultIndex;

    uint256 internal constant START = 1_796_688_000;
    address internal constant SENTINEL = address(1);
    /// How many reads the core's `vault_verify` takes.
    uint256 internal constant VERIFIER_READS = 16;

    function setUpFork() internal {
        fx = vm.readFile("fixtures/vault-lifecycle.json");
        pinned = vm.readFile("fixtures/pinned-code.json");
        vm.chainId(vm.parseJsonUint(fx, ".chain_id"));
        vm.warp(START);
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
            address at = pin(names[i]);
            assertEq(at, vm.parseJsonAddress(pinned, string.concat(".pins.", names[i], ".address")), "pin address");
            vm.etch(at, vm.parseJsonBytes(pinned, string.concat(".pins.", names[i], ".code")));
        }
        owner = vm.parseJsonAddress(fx, ".accounts.owner");
        guardian = vm.parseJsonAddress(fx, ".accounts.guardian");
        nextGuardian = vm.parseJsonAddress(fx, ".accounts.next_guardian");
        stranger = vm.parseJsonAddress(fx, ".accounts.stranger");
    }

    function pin(string memory name) internal view returns (address) {
        return vm.parseJsonAddress(fx, string.concat(".pins.", name));
    }

    function vaultKey(uint256 index, string memory field) internal pure returns (string memory) {
        return string.concat(".vaults[", digit(index), "].", field);
    }

    function digit(uint256 n) internal pure returns (string memory) {
        if (n == 0) return "0";
        uint256 length;
        for (uint256 m = n; m != 0; m /= 10) {
            length++;
        }
        bytes memory out = new bytes(length);
        for (uint256 m = n; m != 0; m /= 10) {
            out[--length] = bytes1(uint8(48 + (m % 10)));
        }
        return string(out);
    }

    function hexOf(bytes memory data) internal pure returns (string memory) {
        bytes memory digits = "0123456789abcdef";
        bytes memory out = new bytes(2 + data.length * 2);
        out[0] = "0";
        out[1] = "x";
        for (uint256 i = 0; i < data.length; i++) {
            out[2 + i * 2] = digits[uint8(data[i]) >> 4];
            out[3 + i * 2] = digits[uint8(data[i]) & 0x0f];
        }
        return string(out);
    }

    /// Runs the reads the core's verifier asks for against the current state and writes the
    /// answers, so a Rust test can run the verifier on what the real contracts return.
    function writeSnapshot(string memory readsKey, string memory name) internal {
        string memory out = "";
        for (uint256 i = 0; i < VERIFIER_READS; i++) {
            string memory at = string.concat(readsKey, "[", digit(i), "]");
            address to = vm.parseJsonAddress(fx, string.concat(at, ".to"));
            bytes memory data = vm.parseJsonBytes(fx, string.concat(at, ".data"));
            bytes memory answer;
            if (data.length == 0) {
                answer = to.code;
            } else {
                bool ok;
                (ok, answer) = to.staticcall(data);
                assertTrue(ok, "a verifier read reverted");
            }
            out = string.concat(out, i == 0 ? "" : ",", '"', hexOf(answer), '"');
        }
        vm.createDir("out/snapshots", true);
        vm.writeFile(string.concat("out/snapshots/", name, ".json"), string.concat('{"results":[', out, "]}"));
    }

    /// The call must revert with exactly `reason`, as `Error(string)`.
    function expectFail(Call memory c, string memory reason) internal {
        expectFailWith(c, abi.encodeWithSignature("Error(string)", reason));
    }

    function expectFailWith(Call memory c, bytes memory data) internal {
        vm.prank(c.from);
        (bool ok, bytes memory out) = c.to.call{value: c.value}(c.data);
        assertTrue(!ok, "the call should have reverted");
        assertEq(out, data);
    }

    /// The call must revert; a refusal with no reason, as a non-payable function gives.
    function expectFailAny(Call memory c) internal {
        vm.prank(c.from);
        (bool ok,) = c.to.call{value: c.value}(c.data);
        assertTrue(!ok, "the call should have reverted");
    }

    /// Sends the vault's creation batch from the owner, as the app does, and loads its addresses.
    function createVault(uint256 index) internal returns (uint256 gasUsed) {
        vaultIndex = index;
        safe = vm.parseJsonAddress(fx, vaultKey(index, "safe"));
        delay = vm.parseJsonAddress(fx, vaultKey(index, "delay"));
        canceller = vm.parseJsonAddress(fx, vaultKey(index, "canceller"));
        cooldown = vm.parseJsonUint(fx, vaultKey(index, "cooldown_secs"));
        Call memory setup = readCall(string.concat(".vaults[", digit(index), "].setup"));
        vm.deal(setup.from, 100 ether);
        gasUsed = mustSendMeasured(setup);
    }

    function readCall(string memory key) internal view returns (Call memory c) {
        c.from = vm.parseJsonAddress(fx, string.concat(key, ".from"));
        c.to = vm.parseJsonAddress(fx, string.concat(key, ".to"));
        c.value = vm.parseJsonUint(fx, string.concat(key, ".value"));
        c.data = vm.parseJsonBytes(fx, string.concat(key, ".data"));
    }

    function send(Call memory c) internal returns (bool ok) {
        vm.prank(c.from);
        (ok,) = c.to.call{value: c.value}(c.data);
    }

    function mustSend(Call memory c) internal {
        vm.prank(c.from);
        (bool ok, bytes memory out) = c.to.call{value: c.value}(c.data);
        if (!ok) {
            assembly {
                revert(add(out, 32), mload(out))
            }
        }
    }

    /// Like `mustSend`, and returns the gas the call itself used, without the test's own work.
    function mustSendMeasured(Call memory c) internal returns (uint256 used) {
        vm.prank(c.from);
        uint256 before = gasleft();
        (bool ok,) = c.to.call{value: c.value}(c.data);
        used = before - gasleft();
        assertTrue(ok, "the call reverted");
    }

    function deposit(uint256 amount) internal {
        vm.deal(stranger, amount);
        vm.prank(stranger);
        (bool ok,) = safe.call{value: amount}("");
        assertTrue(ok, "deposit");
    }

    function lifecycleCall(string memory name) internal view returns (Call memory) {
        return readCall(string.concat(".vaults[", digit(vaultIndex), "].lifecycle.", name));
    }

    function moduleList(address of_) internal view returns (address[] memory list) {
        (list,) = ISafeView(of_).getModulesPaginated(SENTINEL, 10);
    }

    // The first half of the vault's life, shared by the lifecycle test and the attack tests that
    // need the Safe at the nonce the replacement was built for.

    function nonceOf() internal view returns (uint256 txNonce, uint256 queueNonce) {
        txNonce = IDelayView(delay).txNonce();
        queueNonce = IDelayView(delay).queueNonce();
    }

    /// Queue, wait out less than the cooldown, cancel as the guardian.
    function stepCancel() internal {
        deposit(10 ether);
        mustSend(lifecycleCall("queue_a"));
        uint256 queuedAt = block.timestamp;
        (uint256 txNonce, uint256 queueNonce) = nonceOf();
        assertEq(txNonce, 0, "txNonce");
        assertEq(queueNonce, 1, "queueNonce");

        vm.warp(queuedAt + cooldown - 1);
        expectFail(lifecycleCall("execute_b"), "Transaction is still in cooldown");

        uint256 used = mustSendMeasured(lifecycleCall("cancel_a"));
        assertTrue(used < vm.parseJsonUint(fx, ".pins.CANCEL_GAS_LIMIT"), "a cancel costs more than the pinned limit");
        (txNonce, queueNonce) = nonceOf();
        assertEq(txNonce, 1, "cancel moves txNonce");
        assertEq(queueNonce, 1, "cancel leaves queueNonce");

        // Even after the cooldown, a cancelled item cannot run.
        vm.warp(queuedAt + cooldown + 1);
        expectFail(lifecycleCall("execute_b"), "Transaction queue is empty");
        assertEq(stranger.balance, 0, "nothing was paid out");
    }

    /// Queue again and execute once the cooldown, to the second, has passed.
    function stepExecute() internal {
        mustSend(lifecycleCall("queue_b"));
        uint256 queuedAt = block.timestamp;
        vm.warp(queuedAt + cooldown - 1);
        expectFail(lifecycleCall("execute_b"), "Transaction is still in cooldown");
        vm.warp(queuedAt + cooldown);
        mustSend(lifecycleCall("execute_b"));
        assertEq(stranger.balance, vm.parseJsonUint(fx, vaultKey(vaultIndex, "lifecycle.item_value")), "paid out");
        (uint256 txNonce, uint256 queueNonce) = nonceOf();
        assertEq(txNonce, 2, "txNonce after execute");
        assertEq(queueNonce, 2, "queueNonce after execute");
        expectFail(lifecycleCall("execute_b"), "Transaction queue is empty");
    }

    /// Queue a withdrawal and release it at once with both phones' signatures.
    function stepRelease() internal {
        mustSend(lifecycleCall("queue_c"));
        uint256 paid = stranger.balance;
        mustSend(readCall(string.concat(".vaults[", digit(vaultIndex), "].lifecycle.release_c.exec")));
        uint256 value = vm.parseJsonUint(fx, vaultKey(vaultIndex, "lifecycle.release_value"));
        assertEq(stranger.balance, paid + value, "released");
        (uint256 txNonce, uint256 queueNonce) = nonceOf();
        assertEq(txNonce, 3, "release moves txNonce past the item");
        assertEq(queueNonce, 3, "queueNonce");
        assertEq(ISafeView(safe).nonce(), 2, "safe nonce");
    }
}
