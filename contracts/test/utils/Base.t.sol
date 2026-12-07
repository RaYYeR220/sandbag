// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Test} from "forge-std/Test.sol";
import {MockUSDC} from "./MockUSDC.sol";
import {MockOptimisticOracleV3} from "./MockOptimisticOracleV3.sol";
import {EventRegistry} from "../../src/EventRegistry.sol";
import {SandbagHub} from "../../src/SandbagHub.sol";
import {ResolutionCourt} from "../../src/ResolutionCourt.sol";
import {IOptimisticOracleV3} from "../../src/interfaces/IOptimisticOracleV3.sol";

abstract contract BaseTest is Test {
    MockUSDC internal usdc;
    MockOptimisticOracleV3 internal uma;
    EventRegistry internal registry;
    SandbagHub internal hub;
    ResolutionCourt internal court;

    address internal curator = makeAddr("curator");
    address internal agent = makeAddr("agent");
    address internal guardian = agent; // the resolver agent is the registry's guardian
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");

    bytes32 internal constant REVENUE = "REVENUE";
    bytes32 internal constant EPS = "EPS_NONGAAP_DILUTED";

    uint64 internal constant BOND = 1e6; // 1 USDC
    uint64 internal constant CHALLENGE = 1 hours;
    uint64 internal constant ESCALATION = 2 hours;
    uint256 internal constant UMA_BOND = 500e6;

    uint64 internal t0;
    uint64 internal closeAt;
    uint64 internal reportAt;
    uint64 internal deadline;
    uint64 internal maxDeadline;
    uint64 internal horizon;

    function setUp() public virtual {
        vm.warp(1_765_000_000);
        usdc = new MockUSDC();
        uma = new MockOptimisticOracleV3(UMA_BOND);
        registry = new EventRegistry(curator, guardian);
        hub = new SandbagHub(curator, address(usdc), registry);
        court = new ResolutionCourt(registry, address(usdc), IOptimisticOracleV3(address(uma)), BOND, CHALLENGE, ESCALATION, 2 hours, "ASSERT_TRUTH");
        vm.prank(curator);
        registry.setCourt(address(court));

        t0 = uint64(block.timestamp);
        closeAt = t0 + 3 days;
        reportAt = closeAt + 30 minutes;
        deadline = reportAt + 2 days;
        maxDeadline = reportAt + 10 days;
        horizon = closeAt + 2 days;

        address[6] memory users = [curator, agent, alice, bob, carol, guardian];
        for (uint256 i; i < users.length; ++i) {
            usdc.mint(users[i], 1_000_000e6);
            vm.prank(users[i]);
            usdc.approve(address(hub), type(uint256).max);
            vm.prank(users[i]);
            usdc.approve(address(court), type(uint256).max);
        }
    }

    function _event() internal returns (uint256 id) {
        vm.prank(curator);
        id = registry.createEvent(
            address(0xb2000000000000000000347AFbA223D7B6b63C),
            "ORCL",
            "FY2027Q2",
            closeAt,
            reportAt,
            deadline,
            maxDeadline,
            keccak256("spec"),
            "ipfs://spec"
        );
        vm.prank(curator);
        registry.setMetrics(id, _bothMetrics());
    }

    function _bothMetrics() internal pure returns (bytes32[] memory a) {
        a = new bytes32[](2);
        a[0] = EPS; // sorted ascending
        a[1] = REVENUE;
    }

    function _bothValues(int256 eps, int256 revenue) internal pure returns (int256[] memory a) {
        a = new int256[](2);
        a[0] = eps;
        a[1] = revenue;
    }

    /// Revenue >= $17.1B (scaled 1e6), opening at 50%, 1% fee, seeded with `seed`.
    function _market(uint256 eventId, uint256 seed) internal returns (uint256 id) {
        vm.prank(curator);
        id = hub.createMarket(uint64(eventId), REVENUE, 17_100_000_000e6, horizon, 100, 0, seed);
    }

    function _metrics1(bytes32 m) internal pure returns (bytes32[] memory a) {
        a = new bytes32[](1);
        a[0] = m;
    }

    function _values1(int256 v) internal pure returns (int256[] memory a) {
        a = new int256[](1);
        a[0] = v;
    }

    function _settleRevenue(uint256 eventId, int256 revenue) internal {
        if (block.timestamp < closeAt) vm.warp(closeAt);
        vm.prank(agent);
        uint256 aid = court.assertValues(eventId, _bothMetrics(), _bothValues(1_470_000, revenue), keccak256("evidence"), "ipfs://ev");
        vm.warp(block.timestamp + CHALLENGE);
        court.finalize(aid);
    }

    function _yes(uint256 marketId) internal pure returns (uint256) {
        return marketId << 1 | 1;
    }

    function _no(uint256 marketId) internal pure returns (uint256) {
        return marketId << 1;
    }
}
