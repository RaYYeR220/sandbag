// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Test} from "forge-std/Test.sol";
import {EventRegistry} from "../../src/EventRegistry.sol";
import {SandbagHub} from "../../src/SandbagHub.sol";
import {ResolutionCourt} from "../../src/ResolutionCourt.sol";
import {IEventRegistry} from "../../src/interfaces/IEventRegistry.sol";
import {IOptimisticOracleV3} from "../../src/interfaces/IOptimisticOracleV3.sol";

interface IMockOracleAncillary {
    struct QueryPoint {
        bytes32 identifier;
        uint256 time;
        bytes ancillaryData;
    }

    function getPendingQueries() external view returns (QueryPoint[] memory);
    function pushPrice(bytes32 identifier, uint256 time, bytes memory ancillaryData, int256 price) external;
}

interface IERC20 {
    function approve(address, uint256) external returns (bool);
    function balanceOf(address) external view returns (uint256);
}

/// @notice Runs the court against UMA's live OptimisticOracleV3 on Base Sepolia, including a UMA-level dispute
///         that is decided by the network's DVM stand-in. Enable with RUN_FORK=true.
contract UmaEscalationForkTest is Test {
    address constant USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;
    address constant OOV3 = 0x0F7fC5E6482f096380db6158f978167b57388deE;
    address constant DVM = 0x54e38A62ED3dC88e2B80cBA50deB940580511D26;

    EventRegistry registry;
    SandbagHub hub;
    ResolutionCourt court;
    address curator = makeAddr("curator");
    address agent = makeAddr("agent");
    address challenger = makeAddr("challenger");
    address umaDisputer = makeAddr("umaDisputer");
    uint256 ev;
    bool enabled;

    function setUp() public {
        enabled = vm.envOr("RUN_FORK", false);
        if (!enabled) return;
        vm.createSelectFork("base_sepolia");
        registry = new EventRegistry(curator, curator);
        hub = new SandbagHub(curator, USDC, registry);
        court = new ResolutionCourt(registry, USDC, IOptimisticOracleV3(OOV3), 1e6, 1 hours, 2 hours, 2 hours);
        vm.prank(curator);
        registry.setCourt(address(court));

        address[3] memory who = [curator, agent, challenger];
        for (uint256 i; i < who.length; ++i) {
            deal(USDC, who[i], 1_000e6);
            vm.startPrank(who[i]);
            IERC20(USDC).approve(address(hub), type(uint256).max);
            IERC20(USDC).approve(address(court), type(uint256).max);
            vm.stopPrank();
        }
        uint64 t = uint64(block.timestamp);
        vm.startPrank(curator);
        ev = registry.createEvent(address(0xb2), "CRM", "FY2027Q3", t + 1 days, t + 1 days, t + 3 days, t + 9 days, keccak256("spec"), "ipfs://spec");
        hub.createMarket(uint64(ev), "REVENUE", 10_300_000_000e6, t + 2 days, 100, 0, 20e6);
        vm.stopPrank();
        vm.warp(t + 1 days);
    }

    function _one(bytes32 m) internal pure returns (bytes32[] memory a) {
        a = new bytes32[](1);
        a[0] = m;
    }

    function _oneV(int256 v) internal pure returns (int256[] memory a) {
        a = new int256[](1);
        a[0] = v;
    }

    /// Wrong figure asserted -> disputed -> escalated to UMA -> UMA disputed -> DVM upholds the challenger.
    function test_fork_fullDisputeThroughUmaDvm() public {
        if (!enabled) return;
        vm.prank(agent);
        uint256 id = court.assertValues(ev, _one("REVENUE"), _oneV(10_900_000_000e6), keccak256("bad"), "ipfs://bad");
        vm.prank(challenger);
        court.dispute(id);
        vm.prank(challenger);
        bytes32 umaId = court.escalate(id, _oneV(10_260_000_000e6), keccak256("8-K ex99.1"), "ipfs://good");
        assertTrue(umaId != bytes32(0));

        // Someone contests the challenger's claim on UMA itself; the question goes to the DVM.
        IOptimisticOracleV3(OOV3).disputeAssertion(umaId, umaDisputer);
        IMockOracleAncillary.QueryPoint[] memory q = IMockOracleAncillary(DVM).getPendingQueries();
        IMockOracleAncillary.QueryPoint memory last = q[q.length - 1];
        IMockOracleAncillary(DVM).pushPrice(last.identifier, last.time, last.ancillaryData, 1e18); // "true"
        IOptimisticOracleV3(OOV3).settleAssertion(umaId);

        (bool rep, int256 v) = registry.valueOf(ev, "REVENUE");
        assertTrue(rep);
        assertEq(v, 10_260_000_000e6, "the DVM-upheld figure settles");
        assertEq(uint8(court.getAssertion(id).state), uint8(ResolutionCourt.State.OVERTURNED));
        assertEq(uint8(hub.resolve(1)), uint8(SandbagHub.Resolution.NO_WINS));
    }

    /// Escalated claim nobody contests on UMA settles after UMA's liveness.
    function test_fork_escalationUncontestedOnUma() public {
        if (!enabled) return;
        vm.prank(agent);
        uint256 id = court.assertValues(ev, _one("REVENUE"), _oneV(10_900_000_000e6), keccak256("bad"), "ipfs://bad");
        vm.prank(challenger);
        court.dispute(id);
        vm.prank(challenger);
        bytes32 umaId = court.escalate(id, _oneV(10_260_000_000e6), keccak256("good"), "ipfs://good");
        vm.warp(block.timestamp + 2 hours);
        IOptimisticOracleV3(OOV3).settleAssertion(umaId);
        (, int256 v) = registry.valueOf(ev, "REVENUE");
        assertEq(v, 10_260_000_000e6);
        assertEq(uint8(registry.status(ev)), uint8(IEventRegistry.Status.SETTLED));
    }
}
