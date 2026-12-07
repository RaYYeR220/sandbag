// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Script, console2} from "forge-std/Script.sol";
import {EventRegistry} from "../src/EventRegistry.sol";
import {SandbagHub} from "../src/SandbagHub.sol";
import {ResolutionCourt} from "../src/ResolutionCourt.sol";
import {IOptimisticOracleV3} from "../src/interfaces/IOptimisticOracleV3.sol";
import {TestUSD} from "../src/testnet/TestUSD.sol";

/// @notice Deploys registry, hub and court and writes deployments/<chainId>.json.
///
///   Base mainnet (8453):  collateral + bond token = USDC, UMA OOv3 0x2aBf1Bd76655de80eDB3086114315Eec75AF500c
///   Base Sepolia (84532): collateral = TestUSD (open faucet), bond token = Circle test USDC (UMA-whitelisted,
///                         UMA minimum bond 0), UMA OOv3 0x0F7fC5E6482f096380db6158f978167b57388deE
///
/// env: PRIVATE_KEY, GUARDIAN, COURT_BOND (default 1e6), CHALLENGE (default 3600), ESCALATION (default 7200),
///      UMA_LIVENESS (default 7200)
contract Deploy is Script {
    address constant USDC_BASE = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address constant USDC_SEPOLIA = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;
    address constant OOV3_BASE = 0x2aBf1Bd76655de80eDB3086114315Eec75AF500c;
    address constant OOV3_SEPOLIA = 0x0F7fC5E6482f096380db6158f978167b57388deE;

    struct Deployed {
        address collateral;
        address bondToken;
        address oo;
        address registry;
        address hub;
        address court;
        address owner;
        address guardian;
    }

    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        bool mainnet = block.chainid == 8453;
        require(mainnet || block.chainid == 84532, "unsupported chain");

        Deployed memory d;
        d.owner = vm.addr(pk);
        d.guardian = vm.envOr("GUARDIAN", d.owner);
        d.bondToken = mainnet ? USDC_BASE : USDC_SEPOLIA;
        d.oo = mainnet ? OOV3_BASE : OOV3_SEPOLIA;

        if (mainnet) {
            // Testnet deployments run with no bond and short windows so anyone can try a dispute in minutes.
            // Mainnet must never: a real bond and windows of at least an hour.
            require(vm.envOr("COURT_BOND", uint256(1e6)) >= 1e6, "mainnet: COURT_BOND < 1 USDC");
            require(vm.envOr("CHALLENGE", uint256(3600)) >= 3600, "mainnet: CHALLENGE < 1h");
            require(vm.envOr("ESCALATION", uint256(7200)) >= 3600, "mainnet: ESCALATION < 1h");
            require(vm.envOr("UMA_LIVENESS", uint256(7200)) >= 3600, "mainnet: UMA_LIVENESS < 1h");
        }

        vm.startBroadcast(pk);
        d.collateral = mainnet ? USDC_BASE : address(new TestUSD(d.owner));
        EventRegistry registry = new EventRegistry(d.owner, d.guardian);
        d.registry = address(registry);
        d.hub = address(new SandbagHub(d.owner, d.collateral, registry));
        d.court = address(
            new ResolutionCourt(
                registry,
                d.bondToken,
                IOptimisticOracleV3(d.oo),
                vm.envOr("COURT_BOND", uint256(1e6)),
                uint64(vm.envOr("CHALLENGE", uint256(3600))),
                uint64(vm.envOr("ESCALATION", uint256(7200))),
                uint64(vm.envOr("UMA_LIVENESS", uint256(7200))),
                // UMA's IdentifierWhitelist differs per chain: Base accepts only ASSERT_TRUTH2, Sepolia ASSERT_TRUTH
                mainnet ? bytes32("ASSERT_TRUTH2") : bytes32("ASSERT_TRUTH")
            )
        );
        registry.setCourt(d.court);
        vm.stopBroadcast();

        _write(d);
        console2.log("registry", d.registry);
        console2.log("hub", d.hub);
        console2.log("court", d.court);
        console2.log("collateral", d.collateral);
    }

    function _write(Deployed memory d) internal {
        string memory k = "deploy";
        vm.serializeUint(k, "chainId", block.chainid);
        vm.serializeUint(k, "startBlock", block.number);
        vm.serializeAddress(k, "collateral", d.collateral);
        vm.serializeAddress(k, "bondToken", d.bondToken);
        vm.serializeAddress(k, "umaOptimisticOracleV3", d.oo);
        vm.serializeAddress(k, "registry", d.registry);
        vm.serializeAddress(k, "hub", d.hub);
        vm.serializeAddress(k, "owner", d.owner);
        vm.serializeAddress(k, "guardian", d.guardian);
        string memory json = vm.serializeAddress(k, "court", d.court);
        vm.writeJson(json, string.concat("deployments/", vm.toString(block.chainid), ".json"));
    }
}
