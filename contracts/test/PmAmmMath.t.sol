// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Test} from "forge-std/Test.sol";
import {PmAmmMath as M} from "../src/libraries/PmAmmMath.sol";

contract PmAmmHarness {
    function g(int256 u) external pure returns (int256) {
        return M.g(u);
    }

    function h(int256 u) external pure returns (int256) {
        return M.h(u);
    }

    function buyYes(int256 u, uint256 L, uint256 c) external pure returns (int256, uint256) {
        return M.quoteBuyYes(u, L, c);
    }

    function buyNo(int256 u, uint256 L, uint256 c) external pure returns (int256, uint256) {
        return M.quoteBuyNo(u, L, c);
    }

    function sellYes(int256 u, uint256 L, uint256 s) external pure returns (int256, uint256) {
        return M.quoteSellYes(u, L, s);
    }

    function sellNo(int256 u, uint256 L, uint256 s) external pure returns (int256, uint256) {
        return M.quoteSellNo(u, L, s);
    }
}

contract PmAmmMathTest is Test {
    struct Row {
        string cdf;
        string g;
        string h;
        string pdf;
        string x;
    }

    PmAmmHarness internal m;
    Row[] internal rows;

    function setUp() public {
        m = new PmAmmHarness();
        Row[] memory parsed = abi.decode(vm.parseJson(vm.readFile("test/vectors/gaussian.json"), ".rows"), (Row[]));
        for (uint256 i; i < parsed.length; ++i) {
            rows.push(parsed[i]);
        }
    }

    function _bounds(int256 u, uint256 L) internal pure returns (int256, uint256) {
        return (bound(u, -3e18, 3e18), bound(L, 1e6, 1e13));
    }

    function test_reserveShapes_matchReference() public view {
        for (uint256 i; i < rows.length; ++i) {
            int256 x = vm.parseInt(rows[i].x);
            if (x < -3.3e18 || x > 3.3e18) continue;
            assertApproxEqAbs(m.g(x), vm.parseInt(rows[i].g), 6e11, "g");
            assertApproxEqAbs(m.h(x), vm.parseInt(rows[i].h), 6e11, "h");
            assertApproxEqAbs(m.h(x) - m.g(x), x, 2, "h - g == u up to rounding");
        }
    }

    /// The NO reserve required after a YES buy never exceeds what the pool actually holds.
    function testFuzz_buyYes_conservative(int256 u, uint256 L, uint256 c) public view {
        (u, L) = _bounds(u, L);
        c = bound(c, 1, L);
        try m.buyYes(u, L, c) returns (int256 uNew, uint256 yesOut) {
            assertGe(uNew, u);
            assertLe(m.h(uNew), m.h(u) + int256(c * 1e18 / L) + 1, "pool NO solvency");
            assertGe(yesOut, c, "at least the split");
            // and it is tight: one nudge further would break solvency (unless clamped / dust)
            if (uNew > u && uNew < 3.3e18 - 2e9) {
                assertGt(m.h(uNew + 2e9), m.h(u) + int256(c * 1e18 / L), "root is tight");
            }
        } catch {}
    }

    function testFuzz_buyNo_conservative(int256 u, uint256 L, uint256 c) public view {
        (u, L) = _bounds(u, L);
        c = bound(c, 1, L);
        try m.buyNo(u, L, c) returns (int256 uNew, uint256 noOut) {
            assertLe(uNew, u);
            assertLe(m.g(uNew), m.g(u) + int256(c * 1e18 / L) + 1, "pool YES solvency");
            assertGe(noOut, c);
        } catch {}
    }

    /// Buying then immediately selling what you bought never returns more collateral than you put in.
    function testFuzz_roundTrip_yes_noFreeLunch(int256 u, uint256 L, uint256 c) public view {
        (u, L) = _bounds(u, L);
        c = bound(c, 1e3, L / 2);
        try m.buyYes(u, L, c) returns (int256 u1, uint256 yesOut) {
            try m.sellYes(u1, L, yesOut) returns (int256, uint256 back) {
                assertLe(back, c, "round trip must not profit");
            } catch {}
        } catch {}
    }

    function testFuzz_roundTrip_no_noFreeLunch(int256 u, uint256 L, uint256 c) public view {
        (u, L) = _bounds(u, L);
        c = bound(c, 1e3, L / 2);
        try m.buyNo(u, L, c) returns (int256 u1, uint256 noOut) {
            try m.sellNo(u1, L, noOut) returns (int256, uint256 back) {
                assertLe(back, c, "round trip must not profit");
            } catch {}
        } catch {}
    }

    /// Splitting one buy into two never yields more tokens than the single buy.
    function testFuzz_noSplittingGain(int256 u, uint256 L, uint256 c1, uint256 c2) public view {
        (u, L) = _bounds(u, L);
        c1 = bound(c1, 1e3, L / 4);
        c2 = bound(c2, 1e3, L / 4);
        try m.buyYes(u, L, c1 + c2) returns (int256, uint256 one) {
            (int256 ua, uint256 a) = m.buyYes(u, L, c1);
            (, uint256 b) = m.buyYes(ua, L, c2);
            // Root-finding granularity (NUDGE in u) and Phi's fit error bound any gain from splitting by
            // 1e-8 of the trade plus 2 * L * NUDGE / WAD token units: micro-dollars, far below any fee.
            assertLe(a + b, one + one / 1e8 + 2 * L * 1e6 / 1e18 + 2, "splitting must not beat a single trade");
        } catch {}
    }

    /// At 50/50 a small buy pays roughly the marginal price.
    function test_smallBuy_atMid_paysAboutHalf() public view {
        uint256 L = 1_000e6; // 1,000 USDC of effective liquidity
        (int256 uNew, uint256 yesOut) = m.buyYes(0, L, 1e6); // spend 1 USDC
        assertGt(uNew, 0);
        // ~2 YES for 1 USDC at p = 0.5, minus price impact
        assertApproxEqRel(yesOut, 2e6, 0.01e18);
    }

    function test_sellIsClosedForm() public view {
        uint256 L = 500e6;
        (int256 uNew,) = m.sellYes(0.4e18, L, 50e6);
        assertEq(uNew, 0.4e18 - 0.1e18);
    }

    function test_tooLargeBuy_reverts() public {
        vm.expectRevert(M.PriceOutOfRange.selector);
        m.buyYes(3.2e18, 10e6, 1_000e6);
    }
}
