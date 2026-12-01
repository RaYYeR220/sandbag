// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {BaseTest} from "./utils/Base.t.sol";
import {ResolutionCourt} from "../src/ResolutionCourt.sol";
import {EventRegistry} from "../src/EventRegistry.sol";
import {IEventRegistry} from "../src/interfaces/IEventRegistry.sol";
import {LibString} from "solady/utils/LibString.sol";

contract ResolutionCourtTest is BaseTest {
    uint256 internal ev;

    function setUp() public override {
        super.setUp();
        ev = _event();
        _market(ev, 50e6);
        vm.warp(closeAt);
    }

    function _assert(int256 revenue) internal returns (uint256 id) {
        vm.prank(agent);
        id = court.assertValues(ev, _metrics1(REVENUE), _values1(revenue), keccak256("bundle"), "ipfs://bundle");
    }

    function test_cannotAssertWhileTradingOpen() public {
        uint256 ev2;
        vm.warp(t0);
        vm.prank(curator);
        ev2 = registry.createEvent(address(1), "ADBE", "FY2026Q4", t0 + 1 days, t0 + 1 days, t0 + 2 days, t0 + 3 days, keccak256("s"), "u");
        vm.prank(agent);
        vm.expectRevert(ResolutionCourt.TradingStillOpen.selector);
        court.assertValues(ev2, _metrics1(REVENUE), _values1(1), bytes32(0), "");
    }

    function test_unchallenged_settles_andRefundsBond() public {
        uint256 b0 = usdc.balanceOf(agent);
        uint256 id = _assert(17_200_000_000e6);
        vm.expectRevert(ResolutionCourt.WindowOpen.selector);
        court.finalize(id);
        vm.warp(block.timestamp + CHALLENGE);
        court.finalize(id);
        assertEq(uint8(registry.status(ev)), uint8(IEventRegistry.Status.SETTLED));
        (bool rep, int256 v) = registry.valueOf(ev, REVENUE);
        assertTrue(rep);
        assertEq(v, 17_200_000_000e6);
        assertEq(usdc.balanceOf(agent), b0, "bond returned");
    }

    function test_oneLiveProcessPerEvent() public {
        _assert(1);
        vm.prank(bob);
        vm.expectRevert(ResolutionCourt.ProcessAlreadyLive.selector);
        court.assertValues(ev, _metrics1(REVENUE), _values1(2), bytes32(0), "");
    }

    function test_disputeNotEscalated_asserterTakesBothBonds() public {
        uint256 id = _assert(17_200_000_000e6);
        vm.prank(bob);
        court.dispute(id);
        vm.warp(block.timestamp + ESCALATION);
        uint256 a0 = usdc.balanceOf(agent);
        court.finalize(id);
        assertEq(usdc.balanceOf(agent) - a0, 2 * BOND);
        (, int256 v) = registry.valueOf(ev, REVENUE);
        assertEq(v, 17_200_000_000e6);
    }

    function test_disputeAfterWindow_reverts() public {
        uint256 id = _assert(1);
        vm.warp(block.timestamp + CHALLENGE);
        vm.prank(bob);
        vm.expectRevert(ResolutionCourt.WindowClosed.selector);
        court.dispute(id);
    }

    function test_escalation_umaUpholdsDisputer_counterValuesSettle() public {
        uint256 id = _assert(17_900_000_000e6); // wrong figure
        vm.prank(bob);
        court.dispute(id);
        uint256 b0 = usdc.balanceOf(bob);
        vm.prank(bob);
        bytes32 umaId = court.escalate(id, _values1(17_050_000_000e6), keccak256("counter"), "ipfs://counter");
        assertEq(b0 - usdc.balanceOf(bob), UMA_BOND, "disputer funds UMA's bond");

        // the registry cannot be voided while the question is with UMA
        vm.warp(deadline + 1);
        vm.expectRevert(EventRegistry.CourtBusy.selector);
        registry.voidEvent(ev);

        uma.resolve(umaId, true);
        (, int256 v) = registry.valueOf(ev, REVENUE);
        assertEq(v, 17_050_000_000e6, "the disputer's figure is settled");
        assertEq(usdc.balanceOf(bob) - b0, 2 * BOND, "UMA bond back (from UMA) plus both court bonds");
        assertEq(uint8(court.getAssertion(id).state), uint8(ResolutionCourt.State.OVERTURNED));
    }

    function test_escalation_umaRejectsDisputer_originalSettles() public {
        uint256 id = _assert(17_200_000_000e6);
        vm.prank(bob);
        court.dispute(id);
        vm.prank(bob);
        bytes32 umaId = court.escalate(id, _values1(1), keccak256("x"), "ipfs://x");
        uint256 a0 = usdc.balanceOf(agent);
        uma.resolve(umaId, false);
        (, int256 v) = registry.valueOf(ev, REVENUE);
        assertEq(v, 17_200_000_000e6);
        assertEq(usdc.balanceOf(agent) - a0, 2 * BOND);
    }

    function test_onlyDisputerEscalates_onlyOracleCallsBack() public {
        uint256 id = _assert(1);
        vm.prank(bob);
        court.dispute(id);
        vm.prank(carol);
        vm.expectRevert(ResolutionCourt.NotDisputer.selector);
        court.escalate(id, _values1(2), bytes32(0), "");
        vm.expectRevert(ResolutionCourt.NotOracle.selector);
        court.assertionResolvedCallback(bytes32(uint256(1)), true);
    }

    function test_claimText_isHumanReadable() public {
        uint256 id = _assert(17_200_000_000e6);
        vm.prank(bob);
        court.dispute(id);
        vm.prank(bob);
        bytes32 umaId = court.escalate(id, _values1(17_050_000_000e6), keccak256("c"), "ipfs://c");
        string memory claim = string(uma.claimOf(umaId));
        assertTrue(LibString.contains(claim, "REVENUE=17200000000000000"));
        assertTrue(LibString.contains(claim, "REVENUE=17050000000000000"));
        assertTrue(LibString.contains(claim, "ipfs://c"));
    }

    function test_voidAfterDeadline_whenNobodyAsserted() public {
        vm.warp(deadline + 1);
        registry.voidEvent(ev);
        assertEq(uint8(registry.status(ev)), uint8(IEventRegistry.Status.INVALID));
        vm.prank(agent);
        vm.expectRevert(ResolutionCourt.EventNotOpenForResolution.selector);
        court.assertValues(ev, _metrics1(REVENUE), _values1(1), bytes32(0), "");
    }

    function test_courtIsWiredOnce() public {
        vm.prank(curator);
        vm.expectRevert(EventRegistry.CourtAlreadySet.selector);
        registry.setCourt(address(0xdead));
    }
}
