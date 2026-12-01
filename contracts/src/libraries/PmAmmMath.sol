// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {FixedPointMathLib as FPM} from "solady/utils/FixedPointMathLib.sol";
import {GaussianMath as N} from "./GaussianMath.sol";

/// @title PmAmmMath
/// @notice Pricing for the pm-AMM of Moallemi & Robinson ("pm-AMM: A Uniform AMM for Prediction Markets",
///         Paradigm, 2024), written in the pool's natural coordinate u = (y - x) / L.
///
///         The invariant (y - x) Phi((y - x)/L) + L phi((y - x)/L) - y = 0 is solved by
///             x = L * g(u),  g(u) = phi(u) - u (1 - Phi(u))     (YES reserve)
///             y = L * h(u),  h(u) = phi(u) + u Phi(u)           (NO reserve)
///         so the marginal YES price is Phi(u), h - g = u exactly, h' = Phi(u) and g' = Phi(u) - 1.
///
///         Consequences used below:
///         - selling s outcome tokens moves u by exactly s / L (closed form, no iteration);
///         - buying with c collateral inverts h (or g) with a few Newton steps on a convex monotone function.
///
///         L is the *effective* liquidity in collateral units. The dynamic pm-AMM shrinks it with the square
///         root of the remaining horizon; that schedule lives in the hub, which also re-checks solvency against
///         actual balances after every trade, so these quotes only ever have to be conservative.
library PmAmmMath {
    int256 internal constant WAD = 1e18;
    /// @dev |u| is capped at 3.3, i.e. prices stay inside [0.00048, 0.99952].
    int256 internal constant U_MAX = 3.3e18;
    /// @dev Step used to nudge a Newton root to the pool-favourable side (1e-12 in u).
    int256 internal constant NUDGE = 1e6;
    uint256 internal constant MAX_ITER = 24;

    error PriceOutOfRange();
    error ZeroLiquidity();

    function g(int256 u) internal pure returns (int256) {
        return N.pdf(u) - FPM.sMulWad(u, WAD - N.cdf(u));
    }

    function h(int256 u) internal pure returns (int256) {
        return N.pdf(u) + FPM.sMulWad(u, N.cdf(u));
    }

    /// @notice Marginal price of YES in WAD.
    function price(int256 u) internal pure returns (int256) {
        return N.cdf(u);
    }

    /// @notice Reserves implied by state (u, L), rounded up (what the pool must hold).
    function reserves(int256 u, uint256 L) internal pure returns (uint256 x, uint256 y) {
        x = FPM.mulDivUp(L, uint256(g(u)), uint256(WAD));
        y = FPM.mulDivUp(L, uint256(h(u)), uint256(WAD));
    }

    /// @notice Spend `c` collateral on YES: mint c complete sets, swap the c NO into the pool for YES.
    /// @return uNew state after the trade
    /// @return yesOut total YES delivered to the trader (c from the split + the pool's YES)
    function quoteBuyYes(int256 u, uint256 L, uint256 c) internal pure returns (int256 uNew, uint256 yesOut) {
        if (L == 0) revert ZeroLiquidity();
        int256 target = h(u) + int256(FPM.mulDiv(c, uint256(WAD), L));
        if (h(U_MAX) < target) revert PriceOutOfRange();
        // Tangent from u overshoots to the right of the root for convex increasing h; Newton then
        // descends monotonically onto the root from the right.
        int256 v = u + FPM.sDivWad(target - h(u), N.cdf(u));
        if (v > U_MAX) v = U_MAX;
        for (uint256 i; i < MAX_ITER; ++i) {
            int256 diff = h(v) - target;
            if (diff <= 0) break;
            int256 step = FPM.sDivWad(diff, N.cdf(v));
            if (step < NUDGE) step = NUDGE;
            v -= step;
        }
        while (h(v) > target) v -= NUDGE;
        if (v <= u) return (u, c); // dust: price does not move, trader keeps the split
        uNew = v;
        // The pool pays out exactly the YES its reserve curve releases between u and v (rounded down).
        yesOut = c + FPM.mulDiv(uint256(g(u) - g(v)), L, uint256(WAD));
    }

    /// @notice Spend `c` collateral on NO: mint c complete sets, swap the c YES into the pool for NO.
    function quoteBuyNo(int256 u, uint256 L, uint256 c) internal pure returns (int256 uNew, uint256 noOut) {
        if (L == 0) revert ZeroLiquidity();
        int256 target = g(u) + int256(FPM.mulDiv(c, uint256(WAD), L));
        if (g(-U_MAX) < target) revert PriceOutOfRange();
        // g is convex decreasing; the tangent from u overshoots to the left, Newton climbs back from the left.
        int256 v = u + FPM.sDivWad(target - g(u), N.cdf(u) - WAD);
        if (v < -U_MAX) v = -U_MAX;
        for (uint256 i; i < MAX_ITER; ++i) {
            int256 diff = g(v) - target;
            if (diff <= 0) break;
            int256 step = FPM.sDivWad(diff, WAD - N.cdf(v));
            if (step < NUDGE) step = NUDGE;
            v += step;
        }
        while (g(v) > target) v += NUDGE;
        if (v >= u) return (u, c);
        uNew = v;
        noOut = c + FPM.mulDiv(uint256(h(u) - h(v)), L, uint256(WAD));
    }

    /// @notice Sell `s` YES: s - c YES go into the pool for c NO, then c pairs merge into c collateral.
    function quoteSellYes(int256 u, uint256 L, uint256 s) internal pure returns (int256 uNew, uint256 collateralOut) {
        if (L == 0) revert ZeroLiquidity();
        uNew = u - int256(FPM.mulDivUp(s, uint256(WAD), L));
        if (uNew < -U_MAX) revert PriceOutOfRange();
        int256 dh = h(u) - h(uNew);
        collateralOut = dh <= 0 ? 0 : FPM.mulDiv(uint256(dh), L, uint256(WAD));
    }

    /// @notice Sell `s` NO: s - c NO go into the pool for c YES, then c pairs merge into c collateral.
    function quoteSellNo(int256 u, uint256 L, uint256 s) internal pure returns (int256 uNew, uint256 collateralOut) {
        if (L == 0) revert ZeroLiquidity();
        uNew = u + int256(FPM.mulDivUp(s, uint256(WAD), L));
        if (uNew > U_MAX) revert PriceOutOfRange();
        int256 dg = g(u) - g(uNew);
        collateralOut = dg <= 0 ? 0 : FPM.mulDiv(uint256(dg), L, uint256(WAD));
    }
}
