// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

/// @notice Subset of UMA's OptimisticOracleV3 used by the court.
interface IOptimisticOracleV3 {
    function assertTruth(
        bytes memory claim,
        address asserter,
        address callbackRecipient,
        address escalationManager,
        uint64 liveness,
        address currency,
        uint256 bond,
        bytes32 identifier,
        bytes32 domainId
    ) external returns (bytes32 assertionId);

    function settleAssertion(bytes32 assertionId) external;
    function disputeAssertion(bytes32 assertionId, address disputer) external;
    function getMinimumBond(address currency) external view returns (uint256);
    function defaultIdentifier() external view returns (bytes32);
}

/// @notice Callbacks UMA's OptimisticOracleV3 makes to the callback recipient of an assertion.
interface IOptimisticOracleV3CallbackRecipient {
    function assertionResolvedCallback(bytes32 assertionId, bool assertedTruthfully) external;
    function assertionDisputedCallback(bytes32 assertionId) external;
}
