// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {BaseTest} from "../utils/Base.t.sol";
import {SandbagHub} from "../../src/SandbagHub.sol";
import {console2} from "forge-std/console2.sol";

/// `_feeDebt` is reset to floor(shares * feePerShare / ACC) every time an LP's shares change, so an LP whose share
/// count changes can be paid up to 1 wei more than it accrued per change. Pending fees then sum to more than
/// `feesHeld`, and whoever settles last underflows `m.feesHeld -= owed`. `_settleFees` runs at the top of
/// `removeLiquidity`, so that LP can no longer withdraw ANY of its position, and after trading closes nothing can
/// ever top `feesHeld` up again: the position is frozen for good.
/// Regression for audit H-1: these were the PoCs; after the fix the same sequences leave every LP able to exit.
contract Regression_FeeDeficit is BaseTest {
    uint256 internal constant ACC = 1e18;
    address internal mallory = makeAddr("mallory");
    uint256 internal ev;
    uint256 internal mk;

    function setUp() public override {
        super.setUp();
        usdc.mint(mallory, 1_000e6);
        vm.prank(mallory);
        usdc.approve(address(hub), type(uint256).max);
        ev = _event();
        mk = _market(ev, 100e6); // the curator is the seed LP
    }

    function _held() internal view returns (uint256) {
        return hub.getMarket(mk).feesHeld;
    }

    function _curatorCanExit() internal {
        vm.warp(closeAt);
        _settleRevenue(ev, 17_200_000_000e6);
        hub.resolve(mk);
        assertLe(hub.pendingFees(mk, curator), _held(), "pending fees covered");
        uint256 shares = hub.sharesOf(mk, curator);
        vm.startPrank(curator);
        hub.removeLiquidity(mk, shares, curator);
        hub.claimFees(mk);
        vm.stopPrank();
        assertEq(hub.sharesOf(mk, curator), 0);
    }

    /// Ordinary usage, no attacker: the exact sequence a fuzz run found (four LPs, four trades).
    function test_natural_lastLpCanExit() public {
        uint256[7] memory r = [
            uint256(19092454641395069978789389848974738136314013214270145642448824579540348),
            1460754437397225444524233800195936683497927772664380849925261016,
            88071013505128783455267939668777383935985186035433,
            367354935602589481644757976042117119257803700424249130,
            42958967200532587244066901022355926076207362,
            6302434422064655,
            246788204125793922346426357056
        ];
        _buy(alice, 1, bound(r[3], 1e4, 20e6));
        _add(bob, bound(r[0], 1e4, 30e6));
        _buy(alice, 0, bound(r[4], 1e4, 20e6));
        _add(carol, bound(r[1], 1e4, 30e6));
        _buy(alice, 1, bound(r[5], 1e4, 20e6));
        _add(guardian, bound(r[2], 1e4, 30e6));
        _buy(alice, 0, bound(r[6], 1e4, 20e6));

        uint256 sum = hub.pendingFees(mk, curator) + hub.pendingFees(mk, bob) + hub.pendingFees(mk, carol)
            + hub.pendingFees(mk, guardian);
        assertLe(sum, _held(), "LPs are never owed more than the market holds");

        address[3] memory others = [bob, carol, guardian];
        for (uint256 i; i < 3; ++i) {
            vm.prank(others[i]);
            hub.claimFees(mk);
        }
        _curatorCanExit();
    }

    /// Deliberate: an LP times its own share changes so each one leaves it a fractional wei ahead.
    function test_attacker_cannotFreezeTheSeedLp() public {
        // some ordinary trading first, so feePerShare is non-zero
        vm.prank(alice);
        hub.buy(mk, 1, 5e6, 0, alice);

        uint256 cycles;
        bool yes;
        for (; cycles < 20; ++cycles) {
            assertLe(hub.pendingFees(mk, curator), _held(), "no deficit");
            SandbagHub.Market memory m = hub.getMarket(mk);
            uint256 mx = m.xBal > m.yBal ? m.xBal : m.yBal;

            // 1. join (~10 USDC) with a share count whose debt floors away the largest fraction of a wei
            (uint256 bestA, uint256 bestS, uint256 bestFr) = (0, 0, 0);
            for (uint256 a = 10e6; a < 10e6 + 400; ++a) {
                uint256 s = a * m.totalShares / mx;
                uint256 fr = (s * m.feePerShare) % ACC;
                if (s != 0 && fr >= bestFr) (bestA, bestS, bestFr) = (a, s, fr);
            }
            vm.prank(mallory);
            hub.addLiquidity(mk, bestA, 0, mallory);

            // 2. trade (~0.01-0.05 USDC) a size whose fee leaves that share count with the smallest fraction
            uint256 total = m.totalShares + bestS;
            (uint256 bestB, uint256 bestFr2) = (0, type(uint256).max);
            for (uint256 b = 1e4; b < 5e4; b += 100) {
                uint256 f2 = m.feePerShare + (b * m.feeBps / 10_000) * ACC / total;
                uint256 fr2 = (bestS * f2) % ACC;
                if (fr2 < bestFr2) (bestB, bestFr2) = (b, fr2);
            }
            vm.prank(mallory);
            hub.buy(mk, yes ? 1 : 0, bestB, 0, mallory);
            yes = !yes;

            // 3. leave, collecting floor(s*F2) - floor(s*F1)
            vm.prank(mallory);
            hub.removeLiquidity(mk, bestS, mallory);
        }
        _curatorCanExit();
    }

    function _buy(address who, uint256 o, uint256 a) internal {
        vm.prank(who);
        try hub.buy(mk, o, a, 0, who) {} catch {}
    }

    function _add(address who, uint256 a) internal {
        vm.prank(who);
        try hub.addLiquidity(mk, a, 0, who) {} catch {}
    }
}
