// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {SafeTransferLib} from "solady/utils/SafeTransferLib.sol";
import {LibString} from "solady/utils/LibString.sol";
import {IEventRegistry, ICourtStatus} from "./interfaces/IEventRegistry.sol";
import {IOptimisticOracleV3, IOptimisticOracleV3CallbackRecipient} from "./interfaces/IOptimisticOracleV3.sol";

/// @title ResolutionCourt
/// @notice How a reported number becomes a settled outcome.
///
///         1. The resolver (the registry's guardian, i.e. the Sandbag agent) asserts every figure the event's
///            metric list names, with a hash and URI of the evidence bundle (filing accession number, exhibit
///            hash, the quoted rows), and posts a small bond. Trading must already be closed. Only the resolver
///            may assert, so nobody can grief an event with cheap junk assertions.
///         2. During the challenge window anyone can dispute by matching the bond.
///         3. Anyone can then escalate the dispute to UMA's Optimistic Oracle V3, claiming the asserted figures
///            are NOT what the source reports (including: not published yet), and posts UMA's bond.
///            - UMA upholds the claim: the assertion is REJECTED, nothing settles, the escalator is credited the
///              asserter's bond, and the resolver may assert again.
///            - UMA rejects the claim: the asserted figures settle and the asserter takes both court bonds.
///         4. Unchallenged assertions, and disputes nobody escalates in time, settle as asserted.
///         5. An event nobody settles by its deadline is voided by the registry (every market pays 0.50).
///
///         One live process per event; the registry refuses to void an event while one is open.
///         Bonds are credited and withdrawn (pull), so a blocklisted address can never freeze settlement.
contract ResolutionCourt is IOptimisticOracleV3CallbackRecipient, ICourtStatus {
    using SafeTransferLib for address;

    enum State {
        NONE,
        PENDING,
        DISPUTED,
        ESCALATED,
        ACCEPTED, // the asserted figures were settled
        REJECTED // UMA found the asserted figures wrong; nothing was settled and a new assertion may be filed
    }

    struct Assertion {
        uint256 eventId;
        address asserter;
        address disputer;
        address escalator;
        uint64 assertedAt;
        uint64 disputedAt;
        State state;
        bytes32 evidenceHash;
        bytes32 counterEvidenceHash;
        bytes32 umaAssertionId;
        bytes32[] metrics;
        int256[] values;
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
    /// UMA price identifier for escalations. Must be on the chain's IdentifierWhitelist: ASSERT_TRUTH2 on Base
    /// mainnet (ASSERT_TRUTH is not supported there), ASSERT_TRUTH on Base Sepolia.
    bytes32 public immutable umaIdentifier;

    uint256 public assertionCount;
    mapping(uint256 => Assertion) internal _assertions;
    mapping(uint256 => uint256) public liveAssertionOf; // eventId => assertion id (0 = none)
    mapping(bytes32 => uint256) public assertionOfUma;
    mapping(address => uint256) public bondsOwed;

    /// The resolver's evidence bundle travels onchain as a data URI (accession, exhibit hash, quoted rows): a few KB.
    uint256 public constant MAX_EVIDENCE_URI = 8192;
    /// Escalations come from anyone and their URI is folded into UMA's claim text, so it stays short.
    uint256 public constant MAX_URI = 512;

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
    event Escalated(uint256 indexed assertionId, bytes32 umaAssertionId, bytes32 evidenceHash, string evidenceURI);
    event UmaDisputed(uint256 indexed assertionId, bytes32 umaAssertionId);
    event Finalized(uint256 indexed assertionId, uint256 indexed eventId, State outcome, address bondsTo);

    error EventNotOpenForResolution();
    error TradingStillOpen();
    error ProcessAlreadyLive();
    error LengthMismatch();
    error WrongState();
    error WindowClosed();
    error WindowOpen();
    error NotOracle();
    error UnknownAssertion();
    error WrongMetrics();
    error NotResolver();

    constructor(
        IEventRegistry registry_,
        address bondToken_,
        IOptimisticOracleV3 oracle_,
        uint256 bond_,
        uint64 challengeWindow_,
        uint64 escalationWindow_,
        uint64 umaLiveness_,
        bytes32 umaIdentifier_
    ) {
        registry = registry_;
        bondToken = bondToken_;
        oracle = oracle_;
        bond = bond_;
        challengeWindow = challengeWindow_;
        escalationWindow = escalationWindow_;
        umaLiveness = umaLiveness_;
        umaIdentifier = umaIdentifier_;
    }

    // ================================================================ flow

    function assertValues(
        uint256 eventId,
        bytes32[] calldata metrics,
        int256[] calldata values,
        bytes32 evidenceHash,
        string calldata evidenceURI
    ) external returns (uint256 id) {
        if (msg.sender != registry.guardian()) revert NotResolver();
        if (registry.status(eventId) != IEventRegistry.Status.SCHEDULED) revert EventNotOpenForResolution();
        if (registry.tradingOpen(eventId)) revert TradingStillOpen();
        if (liveAssertionOf[eventId] != 0) revert ProcessAlreadyLive();
        if (metrics.length != values.length || bytes(evidenceURI).length > MAX_EVIDENCE_URI) revert LengthMismatch();
        if (keccak256(abi.encode(metrics)) != registry.metricsHash(eventId)) revert WrongMetrics();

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
    function escalate(uint256 id, bytes32 counterEvidenceHash, string calldata counterEvidenceURI)
        external
        returns (bytes32 umaId)
    {
        Assertion storage a = _get(id);
        if (a.state != State.DISPUTED) revert WrongState();
        // Anyone may escalate: the disputer cannot lock honest parties out by sitting on the right.
        if (block.timestamp >= a.disputedAt + escalationWindow) revert WindowClosed();
        if (bytes(counterEvidenceURI).length > MAX_URI) revert LengthMismatch();

        a.escalator = msg.sender;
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
            umaIdentifier,
            bytes32(0)
        );
        a.umaAssertionId = umaId;
        assertionOfUma[umaId] = id;
        emit Escalated(id, umaId, counterEvidenceHash, counterEvidenceURI);
    }

    /// @notice Settle an assertion whose window passed unchallenged, or whose dispute was never escalated.
    function finalize(uint256 id) external {
        Assertion storage a = _get(id);
        if (a.state == State.PENDING) {
            if (block.timestamp < a.assertedAt + challengeWindow) revert WindowOpen();
            _settle(id, a, a.asserter, bond);
        } else if (a.state == State.DISPUTED) {
            if (block.timestamp < a.disputedAt + escalationWindow) revert WindowOpen();
            _settle(id, a, a.asserter, 2 * bond);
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
        if (assertedTruthfully) {
            // The escalator showed the asserted figures are not what the source reports: close the process
            // without settling anything, so a correct assertion can be filed (or the event voided at its deadline).
            a.state = State.REJECTED;
            liveAssertionOf[a.eventId] = 0;
            bondsOwed[a.escalator] += bond; // the asserter's bond
            bondsOwed[a.disputer] += bond; // the disputer's own bond back
            emit Finalized(id, a.eventId, State.REJECTED, a.escalator);
        } else {
            _settle(id, a, a.asserter, 2 * bond);
        }
    }

    function assertionDisputedCallback(bytes32 umaId) external {
        if (msg.sender != address(oracle)) revert NotOracle();
        emit UmaDisputed(assertionOfUma[umaId], umaId);
    }

    // ================================================================ views

    function withdrawBonds(address to) external returns (uint256 amount) {
        amount = bondsOwed[msg.sender];
        bondsOwed[msg.sender] = 0;
        bondToken.safeTransfer(to, amount);
    }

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

    function _settle(uint256 id, Assertion storage a, address bondsTo, uint256 amount) internal {
        a.state = State.ACCEPTED;
        liveAssertionOf[a.eventId] = 0;
        registry.settle(a.eventId, a.metrics, a.values, a.evidenceHash);
        bondsOwed[bondsTo] += amount; // pull payment: a blacklisted winner cannot block settlement
        emit Finalized(id, a.eventId, a.state, bondsTo);
    }

    function _get(uint256 id) internal view returns (Assertion storage a) {
        a = _assertions[id];
        if (a.state == State.NONE) revert UnknownAssertion();
    }

    function _claim(uint256 id, Assertion storage a) internal view returns (bytes memory) {
        string memory asserted;
        for (uint256 i; i < a.metrics.length; ++i) {
            string memory m = LibString.fromSmallString(a.metrics[i]);
            string memory v = a.values[i] == type(int256).min ? "NOT_REPORTED" : LibString.toString(a.values[i]);
            asserted = string.concat(asserted, i == 0 ? "" : ", ", m, "=", v);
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
            " (values scaled by 1e6). As of this assertion, these figures are NOT all what the source named by the",
            " event spec reports (including: the source has not published them yet). Evidence: ",
            a.counterEvidenceURI,
            " sha256/keccak ",
            LibString.toHexString(uint256(a.counterEvidenceHash), 32),
            "."
        );
    }
}
