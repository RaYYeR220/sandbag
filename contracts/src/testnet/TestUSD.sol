// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {ERC20} from "solady/tokens/ERC20.sol";

/// @title TestUSD
/// @notice Testnet-only collateral with an open faucet, so anyone can try the markets with zero funds.
///         Never deployed to mainnet; mainnet markets settle in USDC.
contract TestUSD is ERC20 {
    uint256 public constant DRIP = 100e6;
    uint256 public constant COOLDOWN = 1 hours;

    mapping(address => uint256) public lastDrip;

    error Cooldown(uint256 availableAt);

    function name() public pure override returns (string memory) {
        return "Sandbag Test USD";
    }

    function symbol() public pure override returns (string memory) {
        return "tUSD";
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice 100 tUSD per address per hour.
    function faucet(address to) external {
        uint256 next = lastDrip[to] + COOLDOWN;
        if (lastDrip[to] != 0 && block.timestamp < next) revert Cooldown(next);
        lastDrip[to] = block.timestamp;
        _mint(to, DRIP);
    }
}
