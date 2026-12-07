// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {ERC6909} from "solady/tokens/ERC6909.sol";
import {Ownable} from "solady/auth/Ownable.sol";
import {SafeTransferLib} from "solady/utils/SafeTransferLib.sol";
import {FixedPointMathLib as FPM} from "solady/utils/FixedPointMathLib.sol";
import {LibString} from "solady/utils/LibString.sol";
import {PmAmmMath} from "./libraries/PmAmmMath.sol";
import {IEventRegistry} from "./interfaces/IEventRegistry.sol";

/// @title SandbagHub
/// @notice Every strike of every earnings event in one contract: binary YES/NO positions (ERC-6909),
///         fully collateralised by USDC, priced by a dynamic pm-AMM whose liquidity shrinks with the square
///         root of the time left to its horizon. Position id = marketId << 1 | outcome (1 = YES, 0 = NO).
///
///         Accounting invariant per market:
///             YES held by users + YES held by the pool == NO held by users + NO held by the pool == sets
///         and the contract's USDC covers every market's `sets` plus unclaimed LP fees.
///         Solvency of each pool is re-checked against its balances after every trade and liquidity change.
contract SandbagHub is ERC6909, Ownable {
    using SafeTransferLib for address;

    uint256 internal constant WAD = 1e18;
    uint256 internal constant ACC = 1e18;
    uint256 internal constant BPS = 10_000;
    uint256 public constant MIN_TRADE = 1e4; // 0.01 USDC
    uint256 public constant MAX_FEE_BPS = 500;

    uint256 internal constant NO = 0;
    uint256 internal constant YES = 1;

    enum Resolution {
        UNRESOLVED,
        NO_WINS,
        YES_WINS,
        INVALID
    }

    struct Market {
        uint64 eventId;
        uint64 horizon; // the pm-AMM's T: liquidity reaches zero here (always after trading closes)
        uint64 lastSync;
        uint16 feeBps;
        Resolution resolution;
        bytes32 metric; // which reported figure decides the market, e.g. "REVENUE"
        int256 threshold; // YES iff reported value >= threshold (value scaled by 1e6)
        int256 u; // pool state: YES price = Phi(u)
        uint256 L; // effective liquidity, collateral units
        uint256 xBal; // YES owned by the pool's liquidity providers
        uint256 yBal; // NO owned by the pool's liquidity providers
        uint256 sets; // complete sets outstanding = collateral locked for this market
        uint256 totalShares;
        uint256 feePerShare;
        uint256 feesHeld;
    }

    address public immutable collateral;
    IEventRegistry public immutable registry;

    uint256 public marketCount;
    mapping(uint256 => Market) internal _markets;
    mapping(uint256 => mapping(address => uint256)) public sharesOf;
    mapping(uint256 => mapping(address => uint256)) internal _feeDebt;

    event MarketCreated(
        uint256 indexed marketId,
        uint256 indexed eventId,
        bytes32 metric,
        int256 threshold,
        uint64 horizon,
        uint16 feeBps,
        int256 u0,
        uint256 L0,
        uint256 seed
    );
    event Trade(
        uint256 indexed marketId,
        address indexed trader,
        uint256 outcome,
        bool isBuy,
        uint256 collateralAmount,
        uint256 tokenAmount,
        uint256 fee,
        int256 uAfter,
        uint256 priceAfter
    );
    event LiquidityAdded(uint256 indexed marketId, address indexed provider, uint256 amount, uint256 shares);
    event LiquidityRemoved(
        uint256 indexed marketId, address indexed provider, uint256 shares, uint256 collateralOut, uint256 yesOut, uint256 noOut
    );
    event Split(uint256 indexed marketId, address indexed account, uint256 amount);
    event Merge(uint256 indexed marketId, address indexed account, uint256 amount);
    event Resolved(uint256 indexed marketId, Resolution resolution);
    event Redeemed(uint256 indexed marketId, address indexed account, uint256 payout);
    event FeesClaimed(uint256 indexed marketId, address indexed provider, uint256 amount);

    error UnknownMarket();
    error TradingClosed();
    error TooSmall();
    error BadParams();
    error Slippage();
    error Insolvent();
    error NotResolved();
    error BadOutcome();

    constructor(address owner_, address collateral_, IEventRegistry registry_) {
        _initializeOwner(owner_);
        collateral = collateral_;
        registry = registry_;
    }

    // ================================================================ curation

    /// @notice Open a strike on an event and seed its pool. `u0` sets the opening YES price Phi(u0).
    function createMarket(
        uint64 eventId,
        bytes32 metric,
        int256 threshold,
        uint64 horizon,
        uint16 feeBps,
        int256 u0,
        uint256 seed
    ) external onlyOwner returns (uint256 marketId) {
        if (!registry.tradingOpen(eventId)) revert TradingClosed();
        if (!registry.hasMetric(eventId, metric)) revert BadParams();
        if (
            horizon <= registry.closeTime(eventId) || feeBps > MAX_FEE_BPS || u0 > PmAmmMath.U_MAX
                || u0 < -PmAmmMath.U_MAX || seed < MIN_TRADE
        ) revert BadParams();

        collateral.safeTransferFrom(msg.sender, address(this), seed);
        marketId = ++marketCount;
        Market storage m = _markets[marketId];
        m.eventId = eventId;
        m.horizon = horizon;
        m.lastSync = uint64(block.timestamp);
        m.feeBps = feeBps;
        m.metric = metric;
        m.threshold = threshold;
        m.u = u0;
        int256 gx = PmAmmMath.g(u0);
        int256 hy = PmAmmMath.h(u0);
        m.L = FPM.mulDiv(seed, WAD, uint256(gx > hy ? gx : hy));
        m.xBal = seed;
        m.yBal = seed;
        m.sets = seed;
        m.totalShares = seed;
        sharesOf[marketId][msg.sender] = seed;
        _checkSolvent(m);
        emit MarketCreated(marketId, eventId, metric, threshold, horizon, feeBps, u0, m.L, seed);
        emit LiquidityAdded(marketId, msg.sender, seed, seed);
    }

    // ================================================================ trading

    /// @notice Spend `amountIn` USDC on `outcome`. Returns the outcome tokens received.
    function buy(uint256 marketId, uint256 outcome, uint256 amountIn, uint256 minOut, address recipient)
        external
        returns (uint256 out)
    {
        Market storage m = _tradable(marketId);
        if (amountIn < MIN_TRADE) revert TooSmall();
        if (outcome > YES) revert BadOutcome();
        collateral.safeTransferFrom(msg.sender, address(this), amountIn);

        uint256 fee = amountIn * m.feeBps / BPS;
        uint256 c = amountIn - fee;
        _accrueFee(m, fee);

        int256 uNew;
        if (outcome == YES) {
            (uNew, out) = PmAmmMath.quoteBuyYes(m.u, m.L, c);
            m.xBal -= out - c;
            m.yBal += c;
        } else {
            (uNew, out) = PmAmmMath.quoteBuyNo(m.u, m.L, c);
            m.yBal -= out - c;
            m.xBal += c;
        }
        if (out < minOut) revert Slippage();
        m.u = uNew;
        m.sets += c;
        _checkSolvent(m);
        _mint(recipient, _id(marketId, outcome), out);
        emit Trade(marketId, recipient, outcome, true, amountIn, out, fee, uNew, uint256(PmAmmMath.price(uNew)));
    }

    /// @notice Sell `amountIn` outcome tokens for USDC.
    function sell(uint256 marketId, uint256 outcome, uint256 amountIn, uint256 minOut, address recipient)
        external
        returns (uint256 out)
    {
        Market storage m = _tradable(marketId);
        if (amountIn < MIN_TRADE) revert TooSmall();
        if (outcome > YES) revert BadOutcome();
        _burn(msg.sender, _id(marketId, outcome), amountIn);

        int256 uNew;
        uint256 c;
        if (outcome == YES) {
            (uNew, c) = PmAmmMath.quoteSellYes(m.u, m.L, amountIn);
            if (c >= amountIn) revert Insolvent();
            m.xBal += amountIn - c;
            m.yBal -= c;
        } else {
            (uNew, c) = PmAmmMath.quoteSellNo(m.u, m.L, amountIn);
            if (c >= amountIn) revert Insolvent();
            m.yBal += amountIn - c;
            m.xBal -= c;
        }
        m.u = uNew;
        m.sets -= c;
        uint256 fee = c * m.feeBps / BPS;
        _accrueFee(m, fee);
        out = c - fee;
        if (out < minOut) revert Slippage();
        _checkSolvent(m);
        collateral.safeTransfer(recipient, out);
        emit Trade(marketId, recipient, outcome, false, out, amountIn, fee, uNew, uint256(PmAmmMath.price(uNew)));
    }

    // ================================================================ liquidity

    /// @param minShares the least shares the provider accepts, quoted off-chain from the current pool; protects a
    ///        deposit from a pool skewed just before it lands
    function addLiquidity(uint256 marketId, uint256 amount, uint256 minShares, address recipient)
        external
        returns (uint256 newShares)
    {
        Market storage m = _tradable(marketId);
        if (amount < MIN_TRADE || m.totalShares == 0) revert TooSmall();
        collateral.safeTransferFrom(msg.sender, address(this), amount);

        uint256 mx = m.xBal > m.yBal ? m.xBal : m.yBal;
        uint256 xAdd = FPM.mulDiv(amount, m.xBal, mx);
        uint256 yAdd = FPM.mulDiv(amount, m.yBal, mx);
        newShares = FPM.mulDiv(amount, m.totalShares, mx);
        if (newShares == 0) revert TooSmall();
        if (newShares < minShares) revert Slippage();

        _settleFees(m, marketId, recipient);
        m.L += FPM.mulDiv(m.L, amount, mx);
        m.xBal += xAdd;
        m.yBal += yAdd;
        m.sets += amount;
        m.totalShares += newShares;
        sharesOf[marketId][recipient] += newShares;
        _feeDebt[marketId][recipient] = sharesOf[marketId][recipient] * m.feePerShare;
        _checkSolvent(m);

        // Tokens the pool's current shape cannot absorb go back to the provider as positions.
        if (amount > xAdd) _mint(recipient, _id(marketId, YES), amount - xAdd);
        if (amount > yAdd) _mint(recipient, _id(marketId, NO), amount - yAdd);
        emit LiquidityAdded(marketId, recipient, amount, newShares);
    }

    /// @notice Withdraw a share of the pool. Matched YES/NO pairs come back as USDC, the rest as positions.
    ///         Works before and after resolution.
    function removeLiquidity(uint256 marketId, uint256 shareAmount, address recipient)
        external
        returns (uint256 collateralOut, uint256 yesOut, uint256 noOut)
    {
        Market storage m = _market(marketId);
        if (registry.tradingOpen(m.eventId)) _sync(m);
        _settleFees(m, marketId, msg.sender);

        uint256 total = m.totalShares;
        sharesOf[marketId][msg.sender] -= shareAmount;
        _feeDebt[marketId][msg.sender] = sharesOf[marketId][msg.sender] * m.feePerShare;
        yesOut = FPM.mulDiv(m.xBal, shareAmount, total);
        noOut = FPM.mulDiv(m.yBal, shareAmount, total);
        m.L -= FPM.mulDivUp(m.L, shareAmount, total);
        m.xBal -= yesOut;
        m.yBal -= noOut;
        m.totalShares = total - shareAmount;

        collateralOut = yesOut < noOut ? yesOut : noOut;
        yesOut -= collateralOut;
        noOut -= collateralOut;
        m.sets -= collateralOut;
        if (m.L != 0) _checkSolvent(m);

        if (yesOut != 0) _mint(recipient, _id(marketId, YES), yesOut);
        if (noOut != 0) _mint(recipient, _id(marketId, NO), noOut);
        if (collateralOut != 0) collateral.safeTransfer(recipient, collateralOut);
        emit LiquidityRemoved(marketId, msg.sender, shareAmount, collateralOut, yesOut, noOut);
    }

    function claimFees(uint256 marketId) external returns (uint256 amount) {
        amount = _settleFees(_market(marketId), marketId, msg.sender);
    }

    // ================================================================ sets

    function split(uint256 marketId, uint256 amount, address recipient) external {
        Market storage m = _market(marketId);
        if (m.resolution != Resolution.UNRESOLVED) revert TradingClosed();
        collateral.safeTransferFrom(msg.sender, address(this), amount);
        m.sets += amount;
        _mint(recipient, _id(marketId, YES), amount);
        _mint(recipient, _id(marketId, NO), amount);
        emit Split(marketId, recipient, amount);
    }

    function merge(uint256 marketId, uint256 amount, address recipient) external {
        Market storage m = _market(marketId);
        _burn(msg.sender, _id(marketId, YES), amount);
        _burn(msg.sender, _id(marketId, NO), amount);
        m.sets -= amount;
        collateral.safeTransfer(recipient, amount);
        emit Merge(marketId, msg.sender, amount);
    }

    // ================================================================ resolution

    /// @notice Read the settled figure from the registry and fix the outcome. Anyone can call.
    function resolve(uint256 marketId) public returns (Resolution r) {
        Market storage m = _market(marketId);
        r = m.resolution;
        if (r != Resolution.UNRESOLVED) return r;
        IEventRegistry.Status s = registry.status(m.eventId);
        if (s == IEventRegistry.Status.SETTLED) {
            (bool reported, int256 value) = registry.valueOf(m.eventId, m.metric);
            r = !reported ? Resolution.INVALID : value >= m.threshold ? Resolution.YES_WINS : Resolution.NO_WINS;
        } else if (s == IEventRegistry.Status.INVALID) {
            r = Resolution.INVALID;
        } else {
            revert NotResolved();
        }
        m.resolution = r;
        emit Resolved(marketId, r);
    }

    /// @notice Burn all of the caller's positions in a resolved market for USDC.
    function redeem(uint256 marketId, address recipient) external returns (uint256 payout) {
        Resolution r = resolve(marketId);
        Market storage m = _markets[marketId];
        uint256 yesBal = balanceOf(msg.sender, _id(marketId, YES));
        uint256 noBal = balanceOf(msg.sender, _id(marketId, NO));
        if (yesBal != 0) _burn(msg.sender, _id(marketId, YES), yesBal);
        if (noBal != 0) _burn(msg.sender, _id(marketId, NO), noBal);
        if (r == Resolution.YES_WINS) payout = yesBal;
        else if (r == Resolution.NO_WINS) payout = noBal;
        else payout = (yesBal + noBal) / 2;
        m.sets -= payout;
        if (payout != 0) collateral.safeTransfer(recipient, payout);
        emit Redeemed(marketId, msg.sender, payout);
    }

    // ================================================================ views

    function getMarket(uint256 marketId) external view returns (Market memory m) {
        m = _markets[marketId];
        if (m.eventId != 0 && registry.tradingOpen(m.eventId)) m.L = _decayedL(m);
    }

    /// @notice Current YES price in WAD.
    function priceOf(uint256 marketId) external view returns (uint256) {
        return uint256(PmAmmMath.price(_markets[marketId].u));
    }

    function quoteBuy(uint256 marketId, uint256 outcome, uint256 amountIn) external view returns (uint256 out, uint256 priceAfter) {
        Market memory m = _markets[marketId];
        uint256 c = amountIn - amountIn * m.feeBps / BPS;
        uint256 L = _decayedL(m);
        int256 uNew;
        (uNew, out) = outcome == YES ? PmAmmMath.quoteBuyYes(m.u, L, c) : PmAmmMath.quoteBuyNo(m.u, L, c);
        priceAfter = uint256(PmAmmMath.price(uNew));
    }

    function quoteSell(uint256 marketId, uint256 outcome, uint256 amountIn) external view returns (uint256 out, uint256 priceAfter) {
        Market memory m = _markets[marketId];
        uint256 L = _decayedL(m);
        (int256 uNew, uint256 c) =
            outcome == YES ? PmAmmMath.quoteSellYes(m.u, L, amountIn) : PmAmmMath.quoteSellNo(m.u, L, amountIn);
        out = c - c * m.feeBps / BPS;
        priceAfter = uint256(PmAmmMath.price(uNew));
    }

    function pendingFees(uint256 marketId, address provider) external view returns (uint256) {
        Market storage m = _markets[marketId];
        return (sharesOf[marketId][provider] * m.feePerShare - _feeDebt[marketId][provider]) / ACC;
    }

    function positionId(uint256 marketId, uint256 outcome) external pure returns (uint256) {
        return _id(marketId, outcome);
    }

    // ---------------------------------------------------------------- ERC-6909 metadata

    function name(uint256 id) public pure override returns (string memory) {
        return string.concat("Sandbag market ", LibString.toString(id >> 1), id & 1 == 1 ? " YES" : " NO");
    }

    function symbol(uint256 id) public pure override returns (string memory) {
        return id & 1 == 1 ? "YES" : "NO";
    }

    function decimals(uint256) public pure override returns (uint8) {
        return 6;
    }

    function tokenURI(uint256) public pure override returns (string memory) {
        return "";
    }

    // ================================================================ internals

    function _id(uint256 marketId, uint256 outcome) internal pure returns (uint256) {
        return marketId << 1 | outcome;
    }

    function _market(uint256 marketId) internal view returns (Market storage m) {
        m = _markets[marketId];
        if (m.eventId == 0) revert UnknownMarket();
    }

    function _tradable(uint256 marketId) internal returns (Market storage m) {
        m = _market(marketId);
        if (!registry.tradingOpen(m.eventId)) revert TradingClosed();
        _sync(m);
    }

    /// @dev Dynamic pm-AMM schedule: L(t) = L(t0) * sqrt((T - t) / (T - t0)). Liquidity that leaves the
    ///      curve stays in the providers' balances; it just stops being traded against.
    function _decayedL(Market memory m) internal view returns (uint256) {
        if (block.timestamp <= m.lastSync || m.horizon <= block.timestamp) return m.L;
        uint256 ratio = FPM.mulDiv(m.horizon - block.timestamp, WAD, m.horizon - m.lastSync);
        return FPM.mulDiv(m.L, FPM.sqrtWad(ratio), WAD);
    }

    function _sync(Market storage m) internal {
        if (block.timestamp > m.lastSync) {
            m.L = _decayedL(m);
            m.lastSync = uint64(block.timestamp);
        }
    }

    function _checkSolvent(Market storage m) internal view {
        (uint256 xReq, uint256 yReq) = PmAmmMath.reserves(m.u, m.L);
        if (m.xBal < xReq || m.yBal < yReq) revert Insolvent();
    }

    function _accrueFee(Market storage m, uint256 fee) internal {
        if (fee == 0) return;
        m.feesHeld += fee;
        m.feePerShare += fee * ACC / m.totalShares;
    }

    function _settleFees(Market storage m, uint256 marketId, address provider) internal returns (uint256 owed) {
        // Debt is kept in ACC units so the sub-wei remainder is carried, never paid twice.
        owed = (sharesOf[marketId][provider] * m.feePerShare - _feeDebt[marketId][provider]) / ACC;
        _feeDebt[marketId][provider] += owed * ACC;
        if (owed != 0) {
            m.feesHeld -= owed;
            collateral.safeTransfer(provider, owed);
            emit FeesClaimed(marketId, provider, owed);
        }
    }
}
