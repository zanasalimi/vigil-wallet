// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultFork, Call, ISafeView, IDelayView} from "./support/VaultFork.sol";

interface IPadFactory {
    function proxyCreationCode() external pure returns (bytes memory);
    function createProxyWithNonce(address singleton, bytes memory initializer, uint256 saltNonce)
        external
        returns (address);
}

interface IModuleFactory {
    function deployModule(address masterCopy, bytes memory initializer, uint256 saltNonce) external returns (address);
}

/// The inert pad vaults the decoy persona shows beside its decoy vault: a Safe whose only owner
/// is the burn address 0x...dEaD at threshold 1, and a Delay with nothing enabled.
///
/// PLACEHOLDER SOURCE. The core does not export the pad vaults on this branch yet, so the pads
/// are derived below by `placeholderPads`, from the rules the core is being written to: salt
/// `keccak256("vigil-pad-vault-v1" ++ index)`, the 24 hour cooldown, the pinned factories.
/// When the export lands, the fixture writer emits the core's pads under `pads`, `corePads`
/// reads them in place of `placeholderPads`, and a test compares the two; the properties below
/// stay as they are.
contract PadVaultsTest is VaultFork {
    address internal constant BURN = 0x000000000000000000000000000000000000dEaD;
    uint256 internal constant PADS = 4;
    uint256 internal constant PAD_COOLDOWN = 86_400;

    struct Pad {
        address safe;
        address delay;
        bytes createSafe;
        bytes createDelay;
    }

    function setUp() public {
        setUpFork();
    }

    function placeholderPads() internal view returns (Pad[] memory pads) {
        pads = new Pad[](PADS);
        address singleton = pin("SAFE_SINGLETON");
        address safeFactory = pin("SAFE_PROXY_FACTORY");
        address moduleFactory = pin("MODULE_PROXY_FACTORY");
        address master = pin("DELAY_MASTER_COPY");
        address[] memory owners = new address[](1);
        owners[0] = BURN;
        bytes memory safeInit = abi.encodeWithSignature(
            "setup(address[],uint256,address,bytes,address,address,uint256,address)",
            owners,
            1,
            address(0),
            "",
            pin("FALLBACK_HANDLER"),
            address(0),
            0,
            address(0)
        );
        bytes memory proxyInit = bytes.concat(IPadFactory(safeFactory).proxyCreationCode(), abi.encode(singleton));
        bytes memory clone = bytes.concat(
            hex"602d8060093d393df3363d3d373d3d3d363d73", bytes20(master), hex"5af43d82803e903d91602b57fd5bf3"
        );
        for (uint256 i = 0; i < PADS; i++) {
            bytes32 salt = keccak256(abi.encodePacked("vigil-pad-vault-v1", uint8(i)));
            address padSafe = create2(safeFactory, keccak256(abi.encodePacked(keccak256(safeInit), salt)), proxyInit);
            bytes memory delayInit = abi.encodeWithSignature(
                "setUp(bytes)",
                abi.encode(padSafe, padSafe, padSafe, PAD_COOLDOWN, vm.parseJsonUint(fx, ".pins.DELAY_EXPIRATION_SECS"))
            );
            pads[i] = Pad({
                safe: padSafe,
                delay: create2(moduleFactory, keccak256(abi.encodePacked(keccak256(delayInit), salt)), clone),
                createSafe: abi.encodeCall(IPadFactory.createProxyWithNonce, (singleton, safeInit, uint256(salt))),
                createDelay: abi.encodeCall(IModuleFactory.deployModule, (master, delayInit, uint256(salt)))
            });
        }
    }

    function create2(address deployer, bytes32 salt, bytes memory init) internal pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), deployer, salt, keccak256(init))))));
    }

    /// Anyone can deploy a pad, from any account, as the app's setup does for a real vault.
    function deployPads() internal returns (Pad[] memory pads) {
        pads = placeholderPads();
        for (uint256 i = 0; i < pads.length; i++) {
            mustSend(Call(stranger, pin("SAFE_PROXY_FACTORY"), 0, pads[i].createSafe));
            mustSend(Call(stranger, pin("MODULE_PROXY_FACTORY"), 0, pads[i].createDelay));
        }
    }

    function test_everyPadLandsWhereItWasPredictedAndNowhereElse() public {
        Pad[] memory pads = deployPads();
        for (uint256 i = 0; i < pads.length; i++) {
            assertTrue(pads[i].safe.code.length > 0, "a Safe is deployed at the predicted address");
            assertTrue(pads[i].delay.code.length > 0, "a Delay is deployed at the predicted address");
            for (uint256 j = 0; j < i; j++) {
                assertTrue(pads[i].safe != pads[j].safe, "Safe addresses are distinct");
                assertTrue(pads[i].delay != pads[j].delay, "Delay addresses are distinct");
            }
        }
        // A pad exists once. Deploying it again collides, so nobody can swap one out.
        expectFailAny(Call(stranger, pin("SAFE_PROXY_FACTORY"), 0, pads[0].createSafe));
        expectFailAny(Call(stranger, pin("MODULE_PROXY_FACTORY"), 0, pads[0].createDelay));
    }

    function test_aPadSafeHasTheBurnAddressAsItsOnlyOwner() public {
        Pad[] memory pads = deployPads();
        for (uint256 i = 0; i < pads.length; i++) {
            ISafeView s = ISafeView(pads[i].safe);
            address[] memory owners = s.getOwners();
            assertEq(owners.length, 1, "one owner");
            assertEq(owners[0], BURN, "the owner is the burn address");
            assertEq(s.getThreshold(), 1, "threshold");
            assertEq(moduleList(pads[i].safe).length, 0, "no module on the Safe, so the Delay cannot act");
            assertEq(
                keccak256(pads[i].safe.code), vm.parseJsonBytes32(fx, ".pins.SAFE_PROXY_RUNTIME_HASH"), "proxy code"
            );
            assertEq(
                address(uint160(uint256(vm.load(pads[i].safe, bytes32(0))))),
                pin("SAFE_SINGLETON"),
                "the pinned singleton"
            );
        }
    }

    function test_aPadDelayEnablesNothing() public {
        Pad[] memory pads = deployPads();
        for (uint256 i = 0; i < pads.length; i++) {
            IDelayView d = IDelayView(pads[i].delay);
            assertEq(d.owner(), pads[i].safe, "owned by its Safe");
            assertEq(d.avatar(), pads[i].safe, "avatar");
            assertEq(d.target(), pads[i].safe, "target");
            assertEq(d.txCooldown(), PAD_COOLDOWN, "cooldown");
            (address[] memory modules,) = d.getModulesPaginated(SENTINEL, 10);
            assertEq(modules.length, 0, "no module may queue on a pad Delay");
            assertEq(d.queueNonce(), 0, "nothing is queued");
            assertEq(
                keccak256(pads[i].delay.code),
                keccak256(
                    bytes.concat(
                        hex"363d3d373d3d3d363d73",
                        bytes20(pin("DELAY_MASTER_COPY")),
                        hex"5af43d82803e903d91602b57fd5bf3"
                    )
                ),
                "the clone of the pinned master copy"
            );
        }
    }

    function test_nobodyCanMoveWhatIsSentToAPad() public {
        Pad[] memory pads = deployPads();
        for (uint256 i = 0; i < pads.length; i++) {
            vm.deal(pads[i].safe, 1 ether);
            // Neither the Safe nor its Delay will act for a stranger, with or without a queue.
            expectFail(Call(stranger, pads[i].safe, 0, moduleCall()), "GS104");
            expectFail(Call(pads[i].delay, pads[i].safe, 0, moduleCall()), "GS104");
            expectFail(Call(stranger, pads[i].delay, 0, moduleCall()), "Module not authorized");
            expectFail(
                Call(
                    stranger,
                    pads[i].delay,
                    0,
                    abi.encodeWithSignature("executeNextTx(address,uint256,bytes,uint8)", stranger, 1 ether, "", 0)
                ),
                "Transaction queue is empty"
            );
            // Without the owner's signature, the Safe refuses a transaction.
            expectFail(Call(stranger, pads[i].safe, 0, execCall()), "GS020");
            // The Safe's own settings can only be changed by the Safe itself.
            expectFail(
                Call(stranger, pads[i].safe, 0, abi.encodeWithSignature("enableModule(address)", stranger)), "GS031"
            );
            expectFail(
                Call(
                    stranger,
                    pads[i].safe,
                    0,
                    abi.encodeWithSignature("addOwnerWithThreshold(address,uint256)", stranger, 1)
                ),
                "GS031"
            );
            expectFail(
                Call(stranger, pads[i].delay, 0, abi.encodeWithSignature("setTxNonce(uint256)", 1)),
                "Ownable: caller is not the owner"
            );
            assertEq(pads[i].safe.balance, 1 ether, "the funds stay");
        }
    }

    function moduleCall() internal view returns (bytes memory) {
        return
            abi.encodeWithSignature("execTransactionFromModule(address,uint256,bytes,uint8)", stranger, 1 ether, "", 0);
    }

    function execCall() internal view returns (bytes memory) {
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
            ""
        );
    }
}
