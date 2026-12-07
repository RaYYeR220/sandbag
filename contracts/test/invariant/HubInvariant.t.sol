// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Test} from "forge-std/Test.sol";
import {BaseTest} from "../utils/Base.t.sol";
import {SandbagHub} from "../../src/SandbagHub.sol";
import {PmAmmMath} from "../../src/libraries/PmAmmMath.sol";
import {MockUSDC} from "../utils/MockUSDC.sol";

contract HubHandler is Test {
    SandbagHub internal hub;
    MockUSDC internal usdc;
    uint256 internal mk;
    uint64 internal closeAt;
    address[] public actors;

    uint256 public trades;

    constructor(SandbagHub hub_, MockUSDC usdc_, uint256 mk_, uint64 closeAt_, address[] memory actors_) {
        hub = hub_;
        usdc = usdc_;
        mk = mk_;
        closeAt = closeAt_;
        actors = actors_;
    }

    function _actor(uint256 seed) internal view returns (address) {
        return actors[seed % actors.length];
    }

    function buy(uint256 who, bool yes, uint256 amount) external {
        address a = _actor(who);
        amount = bound(amount, 1e4, 40e6);
        vm.prank(a);
        try hub.buy(mk, yes ? 1 : 0, amount, 0, a) {
            ++trades;
        } catch {}
    }

    function sell(uint256 who, bool yes, uint256 frac) external {
        address a = _actor(who);
        uint256 bal = hub.balanceOf(a, mk << 1 | (yes ? 1 : 0));
        uint256 amount = bal * bound(frac, 1, 100) / 100;
        if (amount < 1e4) return;
        vm.prank(a);
        try hub.sell(mk, yes ? 1 : 0, amount, 0, a) {
            ++trades;
        } catch {}
    }

    function addLiquidity(uint256 who, uint256 amount) external {
        address a = _actor(who);
        amount = bound(amount, 1e4, 50e6);
        vm.prank(a);
        try hub.addLiquidity(mk, amount, 0, a) {} catch {}
    }

    function removeLiquidity(uint256 who, uint256 frac) external {
        address a = _actor(who);
        uint256 s = hub.sharesOf(mk, a) * bound(frac, 1, 100) / 100;
        if (s == 0) return;
        vm.prank(a);
        try hub.removeLiquidity(mk, s, a) {} catch {}
    }

    function split(uint256 who, uint256 amount) external {
        address a = _actor(who);
        amount = bound(amount, 1, 10e6);
        vm.prank(a);
        hub.split(mk, amount, a);
    }

    function merge(uint256 who, uint256 frac) external {
        address a = _actor(who);
        uint256 y = hub.balanceOf(a, mk << 1 | 1);
        uint256 n = hub.balanceOf(a, mk << 1);
        uint256 amount = (y < n ? y : n) * bound(frac, 0, 100) / 100;
        if (amount == 0) return;
        vm.prank(a);
        hub.merge(mk, amount, a);
    }

    function warp(uint256 dt) external {
        dt = bound(dt, 1, 6 hours);
        if (block.timestamp + dt < closeAt) vm.warp(block.timestamp + dt);
    }
}

contract HubInvariantTest is BaseTest {
    HubHandler internal handler;
    uint256 internal mk;
    address[] internal actors;

    function setUp() public override {
        super.setUp();
        uint256 ev = _event();
        mk = _market(ev, 80e6);
        actors.push(alice);
        actors.push(bob);
        actors.push(carol);
        actors.push(curator);
        handler = new HubHandler(hub, usdc, mk, closeAt, actors);
        targetContract(address(handler));
    }

    function _supply(uint256 id) internal view returns (uint256 s) {
        for (uint256 i; i < actors.length; ++i) {
            s += hub.balanceOf(actors[i], id);
        }
    }

    /// YES in circulation (users + pool) == NO in circulation == complete sets == locked collateral.
    function invariant_completeSetsBalance() public view {
        SandbagHub.Market memory m = hub.getMarket(mk);
        assertEq(_supply(mk << 1 | 1) + m.xBal, m.sets, "YES side");
        assertEq(_supply(mk << 1) + m.yBal, m.sets, "NO side");
    }

    function invariant_collateralCoversObligations() public view {
        SandbagHub.Market memory m = hub.getMarket(mk);
        assertGe(usdc.balanceOf(address(hub)), m.sets + m.feesHeld);
    }

    function invariant_poolSolvent() public view {
        SandbagHub.Market memory m = hub.getMarket(mk);
        if (m.L == 0) return;
        (uint256 xr, uint256 yr) = PmAmmMath.reserves(m.u, m.L);
        assertGe(m.xBal, xr, "YES reserve");
        assertGe(m.yBal, yr, "NO reserve");
    }

    function invariant_priceInRange() public view {
        uint256 p = hub.priceOf(mk);
        assertGt(p, 0);
        assertLt(p, 1e18);
    }

    function invariant_feesCoverPending() public view {
        uint256 s;
        for (uint256 i; i < actors.length; ++i) s += hub.pendingFees(mk, actors[i]);
        assertLe(s, hub.getMarket(mk).feesHeld, "fee deficit");
    }
}
