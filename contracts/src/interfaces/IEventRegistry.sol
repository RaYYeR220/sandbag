// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

interface IEventRegistry {
    enum Status {
        NONE,
        SCHEDULED,
        SETTLED,
        INVALID
    }

    function status(uint256 eventId) external view returns (Status);
    function tradingOpen(uint256 eventId) external view returns (bool);
    function closeTime(uint256 eventId) external view returns (uint64);
    function valueOf(uint256 eventId, bytes32 metric) external view returns (bool reported, int256 value);
    function guardian() external view returns (address);
    function metricsHash(uint256 eventId) external view returns (bytes32);
    function hasMetric(uint256 eventId, bytes32 metric) external view returns (bool);
    function settle(uint256 eventId, bytes32[] calldata metrics, int256[] calldata values, bytes32 evidenceHash)
        external;
}

interface ICourtStatus {
    function hasLiveProcess(uint256 eventId) external view returns (bool);
}
