// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {BaseTest} from "../utils/Base.t.sol";
import {SandbagHub} from "../../src/SandbagHub.sol";
import {ResolutionCourt} from "../../src/ResolutionCourt.sol";
import {IEventRegistry} from "../../src/interfaces/IEventRegistry.sol";

/// Replays each court attack against the patched court and checks it no longer works.
contract Fix_Court is BaseTest {
    address internal mallory = makeAddr("mallory");
    uint256 internal ev;
    uint256 internal mk;
    int256 internal constant TRUE_REV = 17_200_000_000e6;

    function setUp() public override {
        super.setUp();
        usdc.mint(mallory, 10_000e6);
        vm.startPrank(mallory);
        usdc.approve(address(hub), type(uint256).max);
        usdc.approve(address(court), type(uint256).max);
        vm.stopPrank();
        ev = _event();
        mk = _market(ev, 1_000e6);
        vm.warp(closeAt);
    }

    function _settleTruth() internal {
        vm.prank(agent);
        uint256 id = court.assertValues(ev, _bothMetrics(), _bothValues(1_470_000, TRUE_REV), keccak256("8k"), "ipfs://8k");
        vm.warp(block.timestamp + CHALLENGE);
        court.finalize(id);
        assertEq(uint8(hub.resolve(mk)), uint8(SandbagHub.Resolution.YES_WINS));
    }

    function test_onlyTheResolverMayAssert() public {
        vm.prank(mallory);
        vm.expectRevert(ResolutionCourt.NotResolver.selector);
        court.assertValues(ev, _bothMetrics(), _bothValues(1, 16_000_000_000e6), keccak256("x"), "ipfs://x");
    }

    /// The resolver itself gets a figure wrong: anyone disputes, anyone escalates, UMA upholds, nothing settles,
    /// and the resolver's corrected assertion settles.
    function test_wrongResolverAssertion_anyoneEscalates_rejected_truthSettles() public {
        vm.prank(agent);
        uint256 id = court.assertValues(ev, _bothMetrics(), _bothValues(1, 16_000_000_000e6), keccak256("x"), "ipfs://x");
        vm.prank(mallory);
        court.dispute(id);
        vm.prank(bob); // not the disputer
        bytes32 umaId = court.escalate(id, keccak256("8k"), "ipfs://8k");
        uma.resolve(umaId, true);
        assertEq(uint8(court.getAssertion(id).state), uint8(ResolutionCourt.State.REJECTED));
        assertEq(uint8(registry.status(ev)), uint8(IEventRegistry.Status.SCHEDULED), "nothing settled");
        assertEq(court.bondsOwed(bob), BOND, "escalator is credited the asserter's bond");
        assertEq(court.bondsOwed(mallory), BOND, "disputer gets its bond back");
        _settleTruth();
    }

    function test_junkOrMissingMetric_cannotBeAsserted() public {
        vm.prank(agent);
        vm.expectRevert(ResolutionCourt.WrongMetrics.selector);
        court.assertValues(ev, _metrics1(EPS), _values1(1), bytes32(0), "");
        bytes32[] memory dup = new bytes32[](2);
        (dup[0], dup[1]) = (REVENUE, REVENUE);
        vm.prank(agent);
        vm.expectRevert(ResolutionCourt.WrongMetrics.selector);
        court.assertValues(ev, dup, _bothValues(TRUE_REV, 1), bytes32(0), "");
    }

    function test_gasBrick_listIsBoundedByTheSpec() public {
        bytes32[] memory big = new bytes32[](1450);
        for (uint256 i; i < big.length; ++i) big[i] = bytes32(i + 1);
        vm.prank(agent);
        vm.expectRevert();
        court.assertValues(ev, big, new int256[](1450), bytes32(0), "");
    }

    function test_preReport_negationEscalationRejects() public {
        vm.prank(agent); // a resolver bug asserts before the filing exists
        uint256 id = court.assertValues(ev, _bothMetrics(), _bothValues(1, 1), keccak256("x"), "ipfs://x");
        vm.prank(mallory);
        court.dispute(id);
        vm.prank(bob);
        bytes32 umaId = court.escalate(id, bytes32(0), "the source has not published");
        uma.resolve(umaId, true); // "not what the source reports" is true before the filing exists
        assertEq(uint8(registry.status(ev)), uint8(IEventRegistry.Status.SCHEDULED));
        vm.warp(reportAt);
        _settleTruth();
    }

    function test_unwatchedEscalation_canOnlyReject_neverInstallFigures() public {
        vm.prank(agent);
        uint256 id = court.assertValues(ev, _bothMetrics(), _bothValues(1_470_000, TRUE_REV), keccak256("8k"), "ipfs://8k");
        vm.startPrank(mallory);
        court.dispute(id);
        bytes32 umaId = court.escalate(id, bytes32(0), "");
        vm.stopPrank();
        uma.resolve(umaId, true); // nobody watched UMA
        assertEq(uint8(registry.status(ev)), uint8(IEventRegistry.Status.SCHEDULED), "no false figures settled");
        _settleTruth();
    }

    function test_blacklistedWinner_cannotBlockSettlement() public {
        // bonds are credited, not pushed: finalize makes no transfer to the asserter
        vm.prank(agent);
        uint256 id = court.assertValues(ev, _bothMetrics(), _bothValues(1_470_000, TRUE_REV), keccak256("8k"), "ipfs://8k");
        vm.warp(block.timestamp + CHALLENGE);
        uint256 before = usdc.balanceOf(agent);
        court.finalize(id);
        assertEq(usdc.balanceOf(agent), before);
        assertEq(court.bondsOwed(agent), BOND);
        vm.prank(agent);
        court.withdrawBonds(agent);
        assertEq(usdc.balanceOf(agent), before + BOND);
    }

    function test_hub_rejectsMarketOnUnregisteredMetric() public {
        vm.warp(t0);
        uint256 ev2 = _event();
        vm.prank(curator);
        vm.expectRevert(SandbagHub.BadParams.selector);
        hub.createMarket(uint64(ev2), "NOT_IN_SPEC", 1, horizon, 100, 0, 10e6);
    }

    /// The resolver's onchain evidence bundle is a few KB; an escalator's URI is capped short.
    function test_evidenceUriLimits() public {
        bytes memory big = new bytes(4000);
        for (uint256 i; i < big.length; ++i) big[i] = "a";
        vm.prank(agent);
        uint256 id = court.assertValues(ev, _bothMetrics(), _bothValues(1_470_000, TRUE_REV), keccak256("8k"), string(big));
        vm.prank(mallory);
        court.dispute(id);
        vm.prank(bob);
        vm.expectRevert(ResolutionCourt.LengthMismatch.selector);
        court.escalate(id, bytes32(0), string(new bytes(513)));
        vm.warp(block.timestamp + ESCALATION);
        court.finalize(id);
        assertEq(uint8(registry.status(ev)), uint8(IEventRegistry.Status.SETTLED));
    }
}
