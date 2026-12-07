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

/// @notice Runs the court against UMA's live OptimisticOracleV3: on Base Sepolia including a UMA-level dispute
///         decided by the network's DVM stand-in, and on Base mainnet with the real identifier whitelist and
///         minimum bond. Enable with RUN_FORK=true.
abstract contract ForkSetup is Test {
    EventRegistry registry;
    SandbagHub hub;
    ResolutionCourt court;
    address curator = makeAddr("curator");
    address agent = makeAddr("agent");
    address challenger = makeAddr("challenger");
    address umaDisputer = makeAddr("umaDisputer");
    uint256 ev;
    bool enabled;

    function _deploy(string memory fork, address usdc, address oo, bytes32 identifier, uint256 funds) internal {
        vm.createSelectFork(fork);
        registry = new EventRegistry(curator, agent);
        hub = new SandbagHub(curator, usdc, registry);
        court = new ResolutionCourt(registry, usdc, IOptimisticOracleV3(oo), 1e6, 1 hours, 2 hours, 2 hours, identifier);
        vm.prank(curator);
        registry.setCourt(address(court));

        address[4] memory who = [curator, agent, challenger, umaDisputer];
        for (uint256 i; i < who.length; ++i) {
            deal(usdc, who[i], funds);
            vm.startPrank(who[i]);
            IERC20(usdc).approve(address(hub), type(uint256).max);
            IERC20(usdc).approve(address(court), type(uint256).max);
            IERC20(usdc).approve(oo, type(uint256).max);
            vm.stopPrank();
        }
        uint64 t = uint64(block.timestamp);
        vm.startPrank(curator);
        ev = registry.createEvent(address(0xb2), "CRM", "FY2027Q3", t + 1 days, t + 1 days, t + 3 days, t + 9 days, keccak256("spec"), "ipfs://spec");
        registry.setMetrics(ev, _one("REVENUE"));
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

    function _wrongAssertionEscalated() internal returns (uint256 id, bytes32 umaId) {
        vm.prank(agent);
        id = court.assertValues(ev, _one("REVENUE"), _oneV(10_900_000_000e6), keccak256("bad"), "ipfs://bad");
        vm.prank(challenger);
        court.dispute(id);
        // anyone may escalate, not only the disputer
        vm.prank(umaDisputer);
        umaId = court.escalate(id, keccak256("8-K ex99.1"), "ipfs://good");
        assertTrue(umaId != bytes32(0));
    }

    function _reassertTruthAndSettle() internal {
        vm.prank(agent);
        uint256 id2 = court.assertValues(ev, _one("REVENUE"), _oneV(10_260_000_000e6), keccak256("8k"), "ipfs://8k");
        vm.warp(block.timestamp + 1 hours);
        court.finalize(id2);
        (bool rep, int256 v) = registry.valueOf(ev, "REVENUE");
        assertTrue(rep);
        assertEq(v, 10_260_000_000e6);
        assertEq(uint8(hub.resolve(1)), uint8(SandbagHub.Resolution.NO_WINS));
    }
}

contract UmaEscalationSepoliaForkTest is ForkSetup {
    address constant USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;
    address constant OOV3 = 0x0F7fC5E6482f096380db6158f978167b57388deE;
    address constant DVM = 0x54e38A62ED3dC88e2B80cBA50deB940580511D26;

    function setUp() public {
        enabled = vm.envOr("RUN_FORK", false);
        if (enabled) _deploy("base_sepolia", USDC, OOV3, "ASSERT_TRUTH", 1_000e6);
    }

    /// Wrong figure -> disputed -> escalated -> contested on UMA -> DVM upholds the escalation -> REJECTED,
    /// nothing settles -> the resolver re-asserts the true figure, which settles.
    function test_fork_fullDisputeThroughUmaDvm() public {
        if (!enabled) return;
        (uint256 id, bytes32 umaId) = _wrongAssertionEscalated();
        IOptimisticOracleV3(OOV3).disputeAssertion(umaId, makeAddr("someoneElse"));
        IMockOracleAncillary.QueryPoint[] memory q = IMockOracleAncillary(DVM).getPendingQueries();
        IMockOracleAncillary.QueryPoint memory last = q[q.length - 1];
        IMockOracleAncillary(DVM).pushPrice(last.identifier, last.time, last.ancillaryData, 1e18); // "true"
        IOptimisticOracleV3(OOV3).settleAssertion(umaId);

        assertEq(uint8(court.getAssertion(id).state), uint8(ResolutionCourt.State.REJECTED));
        assertEq(uint8(registry.status(ev)), uint8(IEventRegistry.Status.SCHEDULED), "nothing settled");
        assertEq(court.bondsOwed(umaDisputer), 1e6, "escalator is credited the asserter's bond");
        _reassertTruthAndSettle();
    }

    /// An escalation nobody contests on UMA rejects the assertion after UMA's liveness.
    function test_fork_escalationUncontestedOnUma() public {
        if (!enabled) return;
        (uint256 id, bytes32 umaId) = _wrongAssertionEscalated();
        vm.warp(block.timestamp + 2 hours);
        IOptimisticOracleV3(OOV3).settleAssertion(umaId);
        assertEq(uint8(court.getAssertion(id).state), uint8(ResolutionCourt.State.REJECTED));
        _reassertTruthAndSettle();
    }
}

/// Base mainnet: UMA only whitelists ASSERT_TRUTH2 there, and the USDC minimum bond is 500 USDC.
contract UmaEscalationBaseForkTest is ForkSetup {
    address constant USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address constant OOV3 = 0x2aBf1Bd76655de80eDB3086114315Eec75AF500c;

    function setUp() public {
        enabled = vm.envOr("RUN_FORK", false);
        if (enabled) _deploy("base", USDC, OOV3, "ASSERT_TRUTH2", 2_000e6);
    }

    function test_fork_base_escalationAcceptedByRealOracle() public {
        if (!enabled) return;
        uint256 before = IERC20(USDC).balanceOf(umaDisputer);
        (uint256 id, bytes32 umaId) = _wrongAssertionEscalated();
        assertEq(before - IERC20(USDC).balanceOf(umaDisputer), 500e6, "escalator posts UMA's minimum bond");
        vm.warp(block.timestamp + 2 hours);
        IOptimisticOracleV3(OOV3).settleAssertion(umaId);
        assertEq(uint8(court.getAssertion(id).state), uint8(ResolutionCourt.State.REJECTED));
        _reassertTruthAndSettle();
    }
}
