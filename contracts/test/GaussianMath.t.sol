// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Test} from "forge-std/Test.sol";
import {GaussianMath} from "../src/libraries/GaussianMath.sol";

contract GaussianHarness {
    function cdf(int256 x) external pure returns (int256) {
        return GaussianMath.cdf(x);
    }

    function pdf(int256 x) external pure returns (int256) {
        return GaussianMath.pdf(x);
    }
}

contract GaussianMathTest is Test {
    // Fields are listed alphabetically so they line up with forge's JSON object decoding.
    struct Row {
        string cdf;
        string g;
        string h;
        string pdf;
        string x;
    }

    GaussianHarness internal m;
    Row[] internal rows;

    function setUp() public {
        m = new GaussianHarness();
        string memory json = vm.readFile("test/vectors/gaussian.json");
        Row[] memory parsed = abi.decode(vm.parseJson(json, ".rows"), (Row[]));
        for (uint256 i; i < parsed.length; ++i) {
            rows.push(parsed[i]);
        }
    }

    /// Absolute error of Phi stays below 1.5e-7 against a 50-digit reference on 521 points.
    function test_cdf_matchesReference() public {
        int256 worst;
        for (uint256 i; i < rows.length; ++i) {
            int256 x = vm.parseInt(rows[i].x);
            int256 want = vm.parseInt(rows[i].cdf);
            int256 got = m.cdf(x);
            int256 err = got > want ? got - want : want - got;
            if (err > worst) worst = err;
            assertLe(err, 1.5e11, "cdf abs error");
        }
        emit log_named_int("worst cdf abs error (wad)", worst);
    }

    /// The density is exact up to expWad rounding.
    function test_pdf_matchesReference() public view {
        for (uint256 i; i < rows.length; ++i) {
            int256 x = vm.parseInt(rows[i].x);
            int256 want = vm.parseInt(rows[i].pdf);
            int256 got = m.pdf(x);
            int256 err = got > want ? got - want : want - got;
            assertLe(err, 1e3, "pdf abs error");
        }
    }

    function test_cdf_symmetry(int256 x) public view {
        x = bound(x, -10e18, 10e18);
        int256 s = m.cdf(x) + m.cdf(-x);
        assertApproxEqAbs(s, 1e18, 2, "Phi(x) + Phi(-x) = 1");
    }

    function test_cdf_bounds(int256 x) public view {
        x = bound(x, -50e18, 50e18);
        int256 c = m.cdf(x);
        assertGe(c, 0);
        assertLe(c, 1e18);
    }

    function test_cdf_monotone(int256 a, int256 b) public view {
        a = bound(a, -8e18, 8e18);
        b = bound(b, -8e18, 8e18);
        if (a > b) (a, b) = (b, a);
        assertLe(m.cdf(a), m.cdf(b) + 1, "monotone");
    }

    function test_knownPoints() public view {
        assertApproxEqAbs(m.cdf(0), 0.5e18, 1);
        assertApproxEqAbs(m.cdf(1.959963984540054e18), 0.975e18, 1.5e11);
        assertApproxEqAbs(m.pdf(0), 398942280401432678, 1e3);
    }
}
