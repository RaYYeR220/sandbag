// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Ownable} from "solady/auth/Ownable.sol";
import {IEventRegistry, ICourtStatus} from "./interfaces/IEventRegistry.sol";

/// @title EventRegistry
/// @notice One record per earnings release. The record is written once, before any market on it can trade,
///         and its terms never change afterwards: which tokenized stock it is about, when trading closes,
///         when the report is expected, how long a late report is tolerated, and the hash of the full
///         written spec (metric definitions, source rule, dispute rule). Only two things can move after
///         creation, both in the direction that protects traders and both bounded by the spec:
///         - trading can be closed EARLY (an early filing), never extended;
///         - the resolution deadline can be pushed back for a delayed report, but never past `maxDeadline`.
///         If no value is settled by the deadline, anyone can void the event and every position redeems
///         at half a dollar per token.
contract EventRegistry is IEventRegistry, Ownable {
    struct EarningsEvent {
        address stock; // the tokenized stock (B20) the release is about
        uint64 closeTime; // trading stops here
        uint64 expectedReportTime; // scheduled release
        uint64 deadline; // a settled value must exist by this time, else the event can be voided
        uint64 maxDeadline; // hard cap on extensions, part of the spec
        uint64 createdAt; // block time the terms were frozen; a qualifying filing must come after it
        Status status;
        bytes32 specHash; // keccak256 of the canonical spec document
        bytes32 evidenceHash; // set at settlement: hash of the evidence bundle the values came from
        string ticker;
        string fiscalPeriod;
        string specURI;
    }

    uint256 public eventCount;
    address public court;
    address public guardian;

    mapping(uint256 => EarningsEvent) internal _events;
    mapping(uint256 => mapping(bytes32 => int256)) internal _values;
    mapping(uint256 => mapping(bytes32 => bool)) internal _reported;
    /// keccak256(abi.encode(metrics)) of the list every assertion must state, set once before any market exists
    mapping(uint256 => bytes32) public metricsHash;
    mapping(uint256 => mapping(bytes32 => bool)) public hasMetric;

    uint256 public constant MAX_METRICS = 8;
    /// An asserter states that the source does not report a metric with this value.
    int256 public constant NOT_REPORTED = type(int256).min;

    event CourtSet(address court);
    event MetricsSet(uint256 indexed eventId, bytes32[] metrics);
    event GuardianSet(address guardian);
    event EventCreated(
        uint256 indexed eventId,
        address indexed stock,
        string ticker,
        string fiscalPeriod,
        uint64 closeTime,
        uint64 expectedReportTime,
        uint64 deadline,
        uint64 maxDeadline,
        bytes32 specHash,
        string specURI
    );
    event ClosedEarly(uint256 indexed eventId, uint64 at, string reason);
    event DeadlineExtended(uint256 indexed eventId, uint64 newDeadline, string reason);
    event Settled(uint256 indexed eventId, bytes32[] metrics, int256[] values, bytes32 evidenceHash);
    event Voided(uint256 indexed eventId);

    error BadTimes();
    error UnknownEvent();
    error NotScheduled();
    error TradingStillOpen();
    error TradingClosed();
    error NotCourt();
    error NotGuardian();
    error TooLate();
    error DeadlineNotPassed();
    error CourtBusy();
    error LengthMismatch();
    error CourtAlreadySet();

    constructor(address owner_, address guardian_) {
        _initializeOwner(owner_);
        guardian = guardian_;
        emit GuardianSet(guardian_);
    }

    // ---------------------------------------------------------------- admin

    /// @notice The court can be wired exactly once, so the resolver of a live event can never be swapped.
    function setCourt(address court_) external onlyOwner {
        if (court != address(0)) revert CourtAlreadySet();
        court = court_;
        emit CourtSet(court_);
    }

    function setGuardian(address guardian_) external onlyOwner {
        guardian = guardian_;
        emit GuardianSet(guardian_);
    }

    function createEvent(
        address stock,
        string calldata ticker,
        string calldata fiscalPeriod,
        uint64 closeTime_,
        uint64 expectedReportTime,
        uint64 deadline,
        uint64 maxDeadline,
        bytes32 specHash,
        string calldata specURI
    ) external onlyOwner returns (uint256 eventId) {
        if (
            closeTime_ <= block.timestamp || expectedReportTime < closeTime_ || deadline < expectedReportTime
                || maxDeadline < deadline || specHash == bytes32(0)
        ) revert BadTimes();
        eventId = ++eventCount;
        EarningsEvent storage e = _events[eventId];
        e.stock = stock;
        e.closeTime = closeTime_;
        e.expectedReportTime = expectedReportTime;
        e.deadline = deadline;
        e.maxDeadline = maxDeadline;
        e.createdAt = uint64(block.timestamp);
        e.status = Status.SCHEDULED;
        e.specHash = specHash;
        e.ticker = ticker;
        e.fiscalPeriod = fiscalPeriod;
        e.specURI = specURI;
        emit EventCreated(
            eventId, stock, ticker, fiscalPeriod, closeTime_, expectedReportTime, deadline, maxDeadline, specHash, specURI
        );
    }

    /// @notice Fix, once, the metric list every assertion on this event must state (sorted, unique). Markets can only
    ///         be created on listed metrics, so the list is frozen before any market can trade.
    function setMetrics(uint256 eventId, bytes32[] calldata metrics) external onlyOwner {
        if (_get(eventId).status != Status.SCHEDULED || metricsHash[eventId] != 0) revert NotScheduled();
        if (metrics.length == 0 || metrics.length > MAX_METRICS) revert LengthMismatch();
        for (uint256 i; i < metrics.length; ++i) {
            if (i != 0 && metrics[i] <= metrics[i - 1]) revert LengthMismatch();
            hasMetric[eventId][metrics[i]] = true;
        }
        metricsHash[eventId] = keccak256(abi.encode(metrics));
        emit MetricsSet(eventId, metrics);
    }

    // ---------------------------------------------------------------- lifecycle

    /// @notice Stop trading now, e.g. because the company filed ahead of schedule.
    function closeEarly(uint256 eventId, string calldata reason) external {
        if (msg.sender != guardian && msg.sender != owner()) revert NotGuardian();
        EarningsEvent storage e = _get(eventId);
        if (e.status != Status.SCHEDULED) revert NotScheduled();
        if (block.timestamp >= e.closeTime) revert TradingClosed();
        e.closeTime = uint64(block.timestamp);
        emit ClosedEarly(eventId, uint64(block.timestamp), reason);
    }

    /// @notice Delay rule: a late report pushes the deadline back, never beyond the spec's hard cap.
    function extendDeadline(uint256 eventId, uint64 newDeadline, string calldata reason) external onlyOwner {
        EarningsEvent storage e = _get(eventId);
        if (e.status != Status.SCHEDULED) revert NotScheduled();
        if (block.timestamp > e.deadline) revert TooLate();
        if (newDeadline <= e.deadline || newDeadline > e.maxDeadline) revert BadTimes();
        e.deadline = newDeadline;
        emit DeadlineExtended(eventId, newDeadline, reason);
    }

    function settle(uint256 eventId, bytes32[] calldata metrics, int256[] calldata values, bytes32 evidenceHash)
        external
    {
        if (msg.sender != court) revert NotCourt();
        if (metrics.length != values.length) revert LengthMismatch();
        EarningsEvent storage e = _get(eventId);
        if (e.status != Status.SCHEDULED) revert NotScheduled();
        if (block.timestamp < e.closeTime) revert TradingStillOpen();
        for (uint256 i; i < metrics.length; ++i) {
            if (values[i] == NOT_REPORTED) continue;
            _values[eventId][metrics[i]] = values[i];
            _reported[eventId][metrics[i]] = true;
        }
        e.status = Status.SETTLED;
        e.evidenceHash = evidenceHash;
        emit Settled(eventId, metrics, values, evidenceHash);
    }

    /// @notice Anyone may void an event once its deadline has passed without a settled value,
    ///         unless a resolution is still being decided in the court.
    function voidEvent(uint256 eventId) external {
        EarningsEvent storage e = _get(eventId);
        if (e.status != Status.SCHEDULED) revert NotScheduled();
        if (block.timestamp <= e.deadline) revert DeadlineNotPassed();
        if (court != address(0) && ICourtStatus(court).hasLiveProcess(eventId)) revert CourtBusy();
        e.status = Status.INVALID;
        emit Voided(eventId);
    }

    // ---------------------------------------------------------------- views

    function status(uint256 eventId) external view returns (Status) {
        return _events[eventId].status;
    }

    function tradingOpen(uint256 eventId) external view returns (bool) {
        EarningsEvent storage e = _events[eventId];
        return e.status == Status.SCHEDULED && block.timestamp < e.closeTime;
    }

    function closeTime(uint256 eventId) external view returns (uint64) {
        return _events[eventId].closeTime;
    }

    function valueOf(uint256 eventId, bytes32 metric) external view returns (bool reported, int256 value) {
        return (_reported[eventId][metric], _values[eventId][metric]);
    }

    function getEvent(uint256 eventId) external view returns (EarningsEvent memory) {
        return _events[eventId];
    }

    function _get(uint256 eventId) internal view returns (EarningsEvent storage e) {
        e = _events[eventId];
        if (e.status == Status.NONE) revert UnknownEvent();
    }
}
