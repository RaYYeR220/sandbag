// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {SafeTransferLib} from "solady/utils/SafeTransferLib.sol";
import {IOptimisticOracleV3CallbackRecipient} from "../../src/interfaces/IOptimisticOracleV3.sol";

/// @notice Minimal stand-in for UMA's OOv3: records assertions and lets the test decide the verdict.
contract MockOptimisticOracleV3 {
    using SafeTransferLib for address;

    struct A {
        address asserter;
        address callback;
        address currency;
        uint256 bond;
        bytes claim;
        bool settled;
    }

    uint256 public minimumBond;
    mapping(bytes32 => A) public assertions;
    uint256 internal nonce;

    constructor(uint256 minimumBond_) {
        minimumBond = minimumBond_;
    }

    function getMinimumBond(address) external view returns (uint256) {
        return minimumBond;
    }

    function defaultIdentifier() external pure returns (bytes32) {
        return "ASSERT_TRUTH";
    }

    function assertTruth(
        bytes memory claim,
        address asserter,
        address callbackRecipient,
        address,
        uint64,
        address currency,
        uint256 bond,
        bytes32,
        bytes32
    ) external returns (bytes32 id) {
        require(bond >= minimumBond, "bond");
        if (bond != 0) currency.safeTransferFrom(msg.sender, address(this), bond);
        id = keccak256(abi.encode(++nonce, claim));
        assertions[id] = A(asserter, callbackRecipient, currency, bond, claim, false);
    }

    function claimOf(bytes32 id) external view returns (bytes memory) {
        return assertions[id].claim;
    }

    /// Test hook: resolve with a verdict, refunding the bond to the asserter when truthful.
    function resolve(bytes32 id, bool truthful) external {
        A storage a = assertions[id];
        require(!a.settled, "settled");
        a.settled = true;
        if (truthful && a.bond != 0) a.currency.safeTransfer(a.asserter, a.bond);
        IOptimisticOracleV3CallbackRecipient(a.callback).assertionResolvedCallback(id, truthful);
    }

    function dispute(bytes32 id) external {
        IOptimisticOracleV3CallbackRecipient(assertions[id].callback).assertionDisputedCallback(id);
    }
}
