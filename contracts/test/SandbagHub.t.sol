// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {BaseTest} from "./utils/Base.t.sol";
import {SandbagHub} from "../src/SandbagHub.sol";
import {EventRegistry} from "../src/EventRegistry.sol";
import {PmAmmMath} from "../src/libraries/PmAmmMath.sol";

contract SandbagHubTest is BaseTest {
    uint256 internal ev;
    uint256 internal mk;

    function setUp() public override {
        super.setUp();
        ev = _event();
        mk = _market(ev, 100e6);
    }

    function test_createMarket_opensAtUPrice() public view {
        assertApproxEqAbs(hub.priceOf(mk), 0.5e18, 1);
        SandbagHub.Market memory m = hub.getMarket(mk);
        assertEq(m.sets, 100e6);
        assertEq(hub.sharesOf(mk, curator), 100e6);
        // L = seed / max(g, h) at u = 0 -> 100 / 0.39894
        assertApproxEqRel(m.L, 250_662_827, 1e12);
    }

    function test_buyYes_movesPrice_andMints() public {
        vm.prank(alice);
        uint256 out = hub.buy(mk, 1, 10e6, 0, alice);
        assertEq(hub.balanceOf(alice, _yes(mk)), out);
        assertGt(out, 10e6, "more than the split");
        assertGt(hub.priceOf(mk), 0.5e18);
        SandbagHub.Market memory m = hub.getMarket(mk);
        // 1% fee kept aside for LPs
        assertEq(m.feesHeld, 0.1e6);
        assertEq(m.sets, 100e6 + 9.9e6);
    }

    function test_buyThenSell_losesOnlyFeesAndImpact() public {
        uint256 before = usdc.balanceOf(alice);
        vm.startPrank(alice);
        uint256 out = hub.buy(mk, 1, 10e6, 0, alice);
        hub.sell(mk, 1, out, 0, alice);
        vm.stopPrank();
        uint256 lost = before - usdc.balanceOf(alice);
        assertGt(lost, 0.19e6, "two 1% fees at least");
        assertLt(lost, 0.25e6, "no hidden loss beyond fees and rounding");
    }

    function test_quoteMatchesExecution() public {
        (uint256 q,) = hub.quoteBuy(mk, 0, 7e6);
        vm.prank(bob);
        uint256 out = hub.buy(mk, 0, 7e6, q, bob);
        assertEq(out, q);
    }

    function test_slippageGuard() public {
        (uint256 q,) = hub.quoteBuy(mk, 1, 5e6);
        vm.prank(alice);
        vm.expectRevert(SandbagHub.Slippage.selector);
        hub.buy(mk, 1, 5e6, q + 1, alice);
    }

    function test_tradingStopsAtClose() public {
        vm.warp(closeAt);
        vm.prank(alice);
        vm.expectRevert(SandbagHub.TradingClosed.selector);
        hub.buy(mk, 1, 1e6, 0, alice);
    }

    function test_guardianCanCloseEarly_only() public {
        vm.prank(alice);
        vm.expectRevert(EventRegistry.NotGuardian.selector);
        registry.closeEarly(ev, "early filing");
        vm.prank(guardian);
        registry.closeEarly(ev, "8-K accepted 15:58 ET");
        vm.prank(alice);
        vm.expectRevert(SandbagHub.TradingClosed.selector);
        hub.buy(mk, 1, 1e6, 0, alice);
    }

    function test_liquidityDecays_withSqrtOfTimeLeft() public {
        uint256 L0 = hub.getMarket(mk).L;
        uint256 total = horizon - t0;
        vm.warp(t0 + total * 3 / 4); // a quarter of the horizon left -> half the liquidity
        if (block.timestamp >= closeAt) vm.warp(closeAt - 1);
        uint256 left = horizon - block.timestamp;
        uint256 expected = L0 * _sqrt(left * 1e18 / total) / 1e9;
        assertApproxEqRel(hub.getMarket(mk).L, expected, 1e12);
    }

    function test_addLiquidity_keepsPrice_andIsProportional() public {
        vm.prank(alice);
        hub.buy(mk, 1, 20e6, 0, alice);
        uint256 p = hub.priceOf(mk);
        SandbagHub.Market memory a = hub.getMarket(mk);
        vm.prank(bob);
        uint256 shares = hub.addLiquidity(mk, 50e6, 0, bob);
        SandbagHub.Market memory b = hub.getMarket(mk);
        assertEq(hub.priceOf(mk), p, "price unchanged");
        uint256 mx = a.xBal > a.yBal ? a.xBal : a.yBal;
        assertEq(shares, 50e6 * a.totalShares / mx);
        assertApproxEqRel(b.L, a.L + a.L * 50e6 / mx, 1e9);
        // the side the pool is short of comes back to the provider as a position
        assertGt(hub.balanceOf(bob, _yes(mk)) + hub.balanceOf(bob, _no(mk)), 0);
    }

    function test_feesAccrueToProviders_proRata() public {
        vm.prank(bob);
        hub.addLiquidity(mk, 100e6, 0, bob); // ~ equal shares with the curator
        vm.prank(alice);
        hub.buy(mk, 0, 30e6, 0, alice);
        uint256 c = hub.pendingFees(mk, curator);
        uint256 b = hub.pendingFees(mk, bob);
        assertApproxEqRel(c, b, 0.02e18);
        assertApproxEqAbs(c + b, 0.3e6, 2);
        vm.prank(bob);
        assertEq(hub.claimFees(mk), b);
    }

    function test_resolve_yes_paysWinners() public {
        vm.prank(alice);
        uint256 yes = hub.buy(mk, 1, 10e6, 0, alice);
        vm.prank(bob);
        hub.buy(mk, 0, 10e6, 0, bob);
        _settleRevenue(ev, 17_200_000_000e6); // above the strike
        assertEq(uint8(hub.resolve(mk)), uint8(SandbagHub.Resolution.YES_WINS));
        uint256 a0 = usdc.balanceOf(alice);
        vm.prank(alice);
        hub.redeem(mk, alice);
        assertEq(usdc.balanceOf(alice) - a0, yes);
        vm.prank(bob);
        assertEq(hub.redeem(mk, bob), 0);
    }

    function test_resolve_exactThreshold_isYes() public {
        _settleRevenue(ev, 17_100_000_000e6);
        assertEq(uint8(hub.resolve(mk)), uint8(SandbagHub.Resolution.YES_WINS));
    }

    function test_resolve_missingMetric_isInvalid_halfEach() public {
        vm.prank(alice);
        uint256 yes = hub.buy(mk, 1, 10e6, 0, alice);
        vm.warp(closeAt);
        vm.prank(agent);
        uint256 aid = court.assertValues(ev, _bothMetrics(), _bothValues(1_470_000, type(int256).min), keccak256("e"), "ipfs://e");
        vm.warp(block.timestamp + CHALLENGE);
        court.finalize(aid);
        assertEq(uint8(hub.resolve(mk)), uint8(SandbagHub.Resolution.INVALID));
        vm.prank(alice);
        assertEq(hub.redeem(mk, alice), yes / 2);
    }

    function test_voidedEvent_isInvalid() public {
        vm.warp(deadline + 1);
        registry.voidEvent(ev);
        assertEq(uint8(hub.resolve(mk)), uint8(SandbagHub.Resolution.INVALID));
    }

    function test_unresolved_cannotRedeem() public {
        vm.warp(closeAt + 1);
        vm.expectRevert(SandbagHub.NotResolved.selector);
        hub.redeem(mk, alice);
    }

    /// Full lifecycle: every position and every share is cashed out and the hub ends with at most dust.
    function test_lifecycle_hubIsFullyDrained() public {
        vm.prank(bob);
        hub.addLiquidity(mk, 40e6, 0, bob);
        vm.prank(alice);
        hub.buy(mk, 1, 25e6, 0, alice);
        vm.prank(carol);
        hub.buy(mk, 0, 12e6, 0, carol);
        vm.warp(t0 + 1 days);
        vm.prank(alice);
        hub.sell(mk, 1, 5e6, 0, alice);
        vm.prank(carol);
        hub.split(mk, 3e6, carol);
        _settleRevenue(ev, 16_900_000_000e6); // below the strike: NO wins

        address[4] memory who = [alice, bob, carol, curator];
        for (uint256 i; i < who.length; ++i) {
            uint256 s = hub.sharesOf(mk, who[i]);
            vm.startPrank(who[i]);
            if (s != 0) hub.removeLiquidity(mk, s, who[i]);
            hub.claimFees(mk);
            hub.redeem(mk, who[i]);
            vm.stopPrank();
        }
        SandbagHub.Market memory m = hub.getMarket(mk);
        assertLe(usdc.balanceOf(address(hub)), 10, "only rounding dust remains");
        assertLe(m.sets, 10);
        assertLe(m.feesHeld, 10);
    }

    function test_extendDeadline_boundedBySpec() public {
        vm.prank(curator);
        vm.expectRevert(EventRegistry.BadTimes.selector);
        registry.extendDeadline(ev, maxDeadline + 1, "late");
        vm.prank(curator);
        registry.extendDeadline(ev, maxDeadline, "company rescheduled the release");
        assertEq(registry.getEvent(ev).deadline, maxDeadline);
    }

    function test_onlyCuratorCreatesMarkets() public {
        vm.prank(alice);
        vm.expectRevert();
        hub.createMarket(uint64(ev), REVENUE, 1, horizon, 100, 0, 10e6);
    }

    function test_marketHorizon_mustOutliveTrading() public {
        vm.prank(curator);
        vm.expectRevert(SandbagHub.BadParams.selector);
        hub.createMarket(uint64(ev), REVENUE, 1, closeAt, 100, 0, 10e6);
    }

    function testFuzz_buySell_neverBreaksSolvency(uint256 a, uint256 b, bool side, uint256 dt) public {
        a = bound(a, 1e4, 60e6);
        dt = bound(dt, 0, 3 days - 1);
        vm.prank(alice);
        uint256 out;
        try hub.buy(mk, side ? 1 : 0, a, 0, alice) returns (uint256 o) {
            out = o;
        } catch {
            return;
        }
        vm.warp(t0 + dt);
        b = bound(b, 1e4, out);
        vm.prank(alice);
        try hub.sell(mk, side ? 1 : 0, b, 0, alice) {} catch {}
        SandbagHub.Market memory m = hub.getMarket(mk);
        (uint256 xr, uint256 yr) = PmAmmMath.reserves(m.u, m.L);
        assertGe(m.xBal, xr);
        assertGe(m.yBal, yr);
        assertGe(usdc.balanceOf(address(hub)), m.sets + m.feesHeld);
    }

    function _sqrt(uint256 x) internal pure returns (uint256 z) {
        z = x;
        uint256 y = (x + 1) / 2;
        while (y < z) {
            z = y;
            y = (x / y + y) / 2;
        }
    }
}
