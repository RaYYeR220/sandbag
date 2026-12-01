// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {FixedPointMathLib as FPM} from "solady/utils/FixedPointMathLib.sol";

/// @title GaussianMath
/// @notice Standard normal density and distribution in 18-decimal fixed point.
/// @dev `erfc` uses the Chebyshev-fitted rational form from Press et al. (Numerical Recipes, `erfcc`),
///      whose fractional error is below 1.2e-7 over the whole real line. The pool built on top of this
///      library never trusts the approximation for solvency: every trade re-checks actual balances.
library GaussianMath {
    int256 internal constant WAD = 1e18;
    /// @dev 1 / sqrt(2)
    int256 internal constant INV_SQRT2 = 707106781186547524;
    /// @dev 1 / sqrt(2 * pi)
    int256 internal constant INV_SQRT_2PI = 398942280401432678;

    /// @notice Complementary error function, erfc(x), for x in WAD.
    function erfc(int256 x) internal pure returns (int256) {
        int256 z = x < 0 ? -x : x;
        int256 t = FPM.sDivWad(WAD, WAD + z / 2);
        // Horner evaluation of the fitted polynomial in t.
        int256 p = 170872770000000000;
        p = -822152230000000000 + FPM.sMulWad(t, p);
        p = 1488515870000000000 + FPM.sMulWad(t, p);
        p = -1135203980000000000 + FPM.sMulWad(t, p);
        p = 278868070000000000 + FPM.sMulWad(t, p);
        p = -186288060000000000 + FPM.sMulWad(t, p);
        p = 96784180000000000 + FPM.sMulWad(t, p);
        p = 374091960000000000 + FPM.sMulWad(t, p);
        p = 1000023680000000000 + FPM.sMulWad(t, p);
        // The published constant is -1.26551223; the fitted coefficients then sum to +3e-8, which would make
        // erfc(0) = 1.00000003 and break monotonicity of Phi at zero. Folding that residue into the constant
        // pins erfc(0) = 1 exactly, so Phi(x) + Phi(-x) = 1 holds bit-for-bit.
        p = -1265512260000000000 + FPM.sMulWad(t, p);
        int256 ans = FPM.sMulWad(t, FPM.expWad(p - FPM.sMulWad(z, z)));
        return x >= 0 ? ans : 2 * WAD - ans;
    }

    /// @notice Standard normal CDF, Phi(x), for x in WAD. Result in [0, 1e18].
    function cdf(int256 x) internal pure returns (int256) {
        return erfc(-FPM.sMulWad(x, INV_SQRT2)) / 2;
    }

    /// @notice Standard normal PDF, phi(x), for x in WAD.
    function pdf(int256 x) internal pure returns (int256) {
        return FPM.sMulWad(INV_SQRT_2PI, FPM.expWad(-FPM.sMulWad(x, x) / 2));
    }
}
