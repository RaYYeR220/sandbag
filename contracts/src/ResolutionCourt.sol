// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {SafeTransferLib} from "solady/utils/SafeTransferLib.sol";
import {LibString} from "solady/utils/LibString.sol";
import {IEventRegistry, ICourtStatus} from "./interfaces/IEventRegistry.sol";
import {IOptimisticOracleV3, IOptimisticOracleV3CallbackRecipient} from "./interfaces/IOptimisticOracleV3.sol";

/// @title ResolutionCourt
/// @notice How a reported number becomes a settled outcome.
///
///         1. Anyone (normally the resolver agent) asserts the figures an event's spec asks for, with a hash
///            and URI of the evidence bundle (filing accession number, exhibit hash, the quoted rows), and
///            posts a small bond. Trading must already be closed.
///         2. During the challenge window anyone can dispute by matching the bond.
///         3. A disputer who wants to overturn the assertion escalates to UMA's Optimistic Oracle V3 with the
///            figures they claim are correct, posting UMA's bond. UMA's own challenge period and, if needed,
///            its DVM vote decide. The court settles whichever side UMA upholds, and the winner takes both
///            court bonds.
///         4. Unchallenged assertions, and disputes nobody escalates in time, settle as asserted.
///
///         One live process per event; the registry refuses to void an event while one is open.
contract ResolutionCourt is IOptimisticOracleV3CallbackRecipient, ICourtStatus {
    using SafeTransferLib for address;

    enum State {
        NONE,
        PENDING,
        DISPUTED,
        ESCALATED,
        ACCEPTED, // the asserted figures were settled
        OVERTURNED // UMA upheld the disputer's figures, which were settled instead
    }

    struct Assertion {
        uint256 eventId;
        address asserter;
        address disputer;
        uint64 assertedAt;
        uint64 disputedAt;
        State state;
        bytes32 evidenceHash;
        bytes32 counterEvidenceHash;
        bytes32 umaAssertionId;
        bytes32[] metrics;
        int256[] values;
        int256[] counterValues;
        string evidenceURI;
        string counterEvidenceURI;
    }

    IEventRegistry public immutable registry;
    address public immutable bondToken;
    IOptimisticOracleV3 public immutable oracle;
    uint256 public immutable bond;
    uint64 public immutable challengeWindow;
    uint64 public immutable escalationWindow;
    uint64 public immutable umaLiveness;

    uint256 public assertionCount;
    mapping(uint256 => Assertion) internal _assertions;
    mapping(uint256 => uint256) public liveAssertionOf; // eventId => assertion id (0 = none)
    mapping(bytes32 => uint256) public assertionOfUma;

    event Asserted(
        uint256 indexed assertionId,
        uint256 indexed eventId,
        address indexed asserter,
        bytes32[] metrics,
        int256[] values,
        bytes32 evidenceHash,
        string evidenceURI
    );
    event Disputed(uint256 indexed assertionId, address indexed disputer);
    event Escalated(
        uint256 indexed assertionId, bytes32 umaAssertionId, int256[] counterValues, bytes32 evidenceHash, string evidenceURI
    );
    event UmaDisputed(uint256 indexed assertionId, bytes32 umaAssertionId);
    event Finalized(uint256 indexed assertionId, uint256 indexed eventId, State outcome, address bondsTo);

    error EventNotOpenForResolution();
    error TradingStillOpen();
    error ProcessAlreadyLive();
    error LengthMismatch();
    error WrongState();
    error WindowClosed();
    error WindowOpen();
    error NotDisputer();
    error NotOracle();
    error UnknownAssertion();

    constructor(
        IEventRegistry registry_,
        address bondToken_,
        IOptimisticOracleV3 oracle_,
        uint256 bond_,
        uint64 challengeWindow_,
        uint64 escalationWindow_,
        uint64 umaLiveness_
    ) {
        registry = registry_;
        bondToken = bondToken_;
        oracle = oracle_;
        bond = bond_;
        challengeWindow = challengeWindow_;
        escalationWindow = escalationWindow_;
        umaLiveness = umaLiveness_;
    }

    // ================================================================ flow

    function assertValues(
        uint256 eventId,
        bytes32[] calldata metrics,
        int256[] calldata values,
        bytes32 evidenceHash,
        string calldata evidenceURI
    ) external returns (uint256 id) {
        if (registry.status(eventId) != IEventRegistry.Status.SCHEDULED) revert EventNotOpenForResolution();
        if (registry.tradingOpen(eventId)) revert TradingStillOpen();
        if (liveAssertionOf[eventId] != 0) revert ProcessAlreadyLive();
        if (metrics.length != values.length || metrics.length == 0) revert LengthMismatch();

        bondToken.safeTransferFrom(msg.sender, address(this), bond);
        id = ++assertionCount;
        Assertion storage a = _assertions[id];
        a.eventId = eventId;
        a.asserter = msg.sender;
        a.assertedAt = uint64(block.timestamp);
        a.state = State.PENDING;
        a.evidenceHash = evidenceHash;
        a.metrics = metrics;
        a.values = values;
        a.evidenceURI = evidenceURI;
        liveAssertionOf[eventId] = id;
        emit Asserted(id, eventId, msg.sender, metrics, values, evidenceHash, evidenceURI);
    }

    function dispute(uint256 id) external {
        Assertion storage a = _get(id);
        if (a.state != State.PENDING) revert WrongState();
        if (block.timestamp >= a.assertedAt + challengeWindow) revert WindowClosed();
        bondToken.safeTransferFrom(msg.sender, address(this), bond);
        a.disputer = msg.sender;
        a.disputedAt = uint64(block.timestamp);
        a.state = State.DISPUTED;
        emit Disputed(id, msg.sender);
    }

    /// @notice The disputer takes the question to UMA, stating the figures they say the source reports.
    ///         The disputer pays UMA's bond and is UMA's asserter, so UMA refunds or slashes them directly.
    function escalate(
        uint256 id,
        int256[] calldata counterValues,
        bytes32 counterEvidenceHash,
        string calldata counterEvidenceURI
    ) external returns (bytes32 umaId) {
        Assertion storage a = _get(id);
        if (a.state != State.DISPUTED) revert WrongState();
        if (msg.sender != a.disputer) revert NotDisputer();
        if (block.timestamp >= a.disputedAt + escalationWindow) revert WindowClosed();
        if (counterValues.length != a.metrics.length) revert LengthMismatch();

        a.counterValues = counterValues;
        a.counterEvidenceHash = counterEvidenceHash;
        a.counterEvidenceURI = counterEvidenceURI;
        a.state = State.ESCALATED;

        uint256 umaBond = oracle.getMinimumBond(bondToken);
        if (umaBond != 0) {
            bondToken.safeTransferFrom(msg.sender, address(this), umaBond);
            bondToken.safeApprove(address(oracle), umaBond);
        }
        umaId = oracle.assertTruth(
            _claim(id, a),
            msg.sender,
            address(this),
            address(0),
            umaLiveness,
            bondToken,
            umaBond,
            oracle.defaultIdentifier(),
            bytes32(0)
        );
        a.umaAssertionId = umaId;
        assertionOfUma[umaId] = id;
        emit Escalated(id, umaId, counterValues, counterEvidenceHash, counterEvidenceURI);
    }

    /// @notice Settle an assertion whose window passed unchallenged, or whose dispute was never escalated.
    function finalize(uint256 id) external {
        Assertion storage a = _get(id);
        if (a.state == State.PENDING) {
            if (block.timestamp < a.assertedAt + challengeWindow) revert WindowOpen();
            _settle(id, a, false, a.asserter, bond);
        } else if (a.state == State.DISPUTED) {
            if (block.timestamp < a.disputedAt + escalationWindow) revert WindowOpen();
            _settle(id, a, false, a.asserter, 2 * bond);
        } else {
            revert WrongState();
        }
    }

    // ================================================================ UMA callbacks

    function assertionResolvedCallback(bytes32 umaId, bool assertedTruthfully) external {
        if (msg.sender != address(oracle)) revert NotOracle();
        uint256 id = assertionOfUma[umaId];
        Assertion storage a = _get(id);
        if (a.state != State.ESCALATED) revert WrongState();
        if (assertedTruthfully) _settle(id, a, true, a.disputer, 2 * bond);
        else _settle(id, a, false, a.asserter, 2 * bond);
    }

    function assertionDisputedCallback(bytes32 umaId) external {
        if (msg.sender != address(oracle)) revert NotOracle();
        emit UmaDisputed(assertionOfUma[umaId], umaId);
    }

    // ================================================================ views

    function hasLiveProcess(uint256 eventId) external view returns (bool) {
        return liveAssertionOf[eventId] != 0;
    }

    function getAssertion(uint256 id) external view returns (Assertion memory) {
        return _assertions[id];
    }

    /// @notice The exact text UMA voters are asked to judge for an escalated assertion.
    function claimText(uint256 id) external view returns (string memory) {
        return string(_claim(id, _assertions[id]));
    }

    // ================================================================ internals

    function _settle(uint256 id, Assertion storage a, bool overturned, address bondsTo, uint256 amount) internal {
        a.state = overturned ? State.OVERTURNED : State.ACCEPTED;
        liveAssertionOf[a.eventId] = 0;
        if (overturned) registry.settle(a.eventId, a.metrics, a.counterValues, a.counterEvidenceHash);
        else registry.settle(a.eventId, a.metrics, a.values, a.evidenceHash);
        bondToken.safeTransfer(bondsTo, amount);
        emit Finalized(id, a.eventId, a.state, bondsTo);
    }

    function _get(uint256 id) internal view returns (Assertion storage a) {
        a = _assertions[id];
        if (a.state == State.NONE) revert UnknownAssertion();
    }

    function _claim(uint256 id, Assertion storage a) internal view returns (bytes memory) {
        string memory asserted;
        string memory counter;
        for (uint256 i; i < a.metrics.length; ++i) {
            string memory m = LibString.fromSmallString(a.metrics[i]);
            asserted = string.concat(asserted, i == 0 ? "" : ", ", m, "=", LibString.toString(a.values[i]));
            if (a.counterValues.length > i) {
                counter = string.concat(counter, i == 0 ? "" : ", ", m, "=", LibString.toString(a.counterValues[i]));
            }
        }
        return abi.encodePacked(
            "Sandbag earnings event #",
            LibString.toString(a.eventId),
            " (registry ",
            LibString.toHexString(address(registry)),
            "): court assertion #",
            LibString.toString(id),
            " stated ",
            asserted,
            ". The figures reported in the source named by the event spec are instead ",
            counter,
            " (all values scaled by 1e6). Evidence: ",
            a.counterEvidenceURI,
            " sha256/keccak ",
            LibString.toHexString(uint256(a.counterEvidenceHash), 32),
            "."
        );
    }
}
