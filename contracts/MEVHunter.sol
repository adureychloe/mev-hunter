// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/**
 * @title MEVHunter
 * @dev MEV 搜索与提取核心合约
 */
contract MEVHunter is AccessControl {
    using SafeERC20 for IERC20;

    bytes32 public constant EXECUTOR_ROLE = keccak256("EXECUTOR_ROLE");
    bytes32 public constant STRATEGIST_ROLE = keccak256("STRATEGIST_ROLE");

    // MEV 机会类型
    enum MEVType {
        ARBITRAGE,
        SANDWICH,
        LIQUIDATION,
        CROSS_CHAIN
    }

    // MEV 机会
    struct MEVOpportunity {
        bytes32 id;
        MEVType mevType;
        address tokenA;
        address tokenB;
        uint256 amount;
        uint256 expectedProfit;
        uint256 gasEstimate;
        uint256 timestamp;
        bool executed;
    }

    // 执行记录
    struct ExecutionRecord {
        bytes32 opportunityId;
        MEVType mevType;
        uint256 profit;
        uint256 gasUsed;
        uint256 gasPrice;
        uint256 timestamp;
        bool success;
        string failureReason;
    }

    // 策略配置
    struct StrategyConfig {
        bool enabled;
        uint256 minProfit;      // 最小利润（wei）
        uint256 maxGasPrice;    // 最大 Gas 价格
        uint256 maxPosition;   // 最大仓位
        uint256 dailyLimit;    // 日限制
    }

    // 状态变量
    mapping(bytes32 => MEVOpportunity) public opportunities;
    mapping(MEVType => StrategyConfig) public strategies;
    mapping(address => bool) public authorizedDexes;
    ExecutionRecord[] public history;

    uint256 public totalProfit;
    uint256 public totalExecutions;
    uint256 public successfulExecutions;
    uint256 public dailyExecutions;
    uint256 public lastExecutionDay;

    // 事件
    event OpportunityDetected(
        bytes32 indexed id,
        MEVType mevType,
        address tokenA,
        address tokenB,
        uint256 expectedProfit
    );
    event OpportunityExecuted(
        bytes32 indexed id,
        uint256 profit,
        uint256 gasUsed
    );
    event ExecutionFailed(
        bytes32 indexed id,
        string reason
    );
    event DexAuthorized(address indexed dex);
    event StrategyUpdated(MEVType indexed strategy, bool enabled);
    event ProfitWithdrawn(address indexed token, uint256 amount);

    constructor(address admin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(EXECUTOR_ROLE, admin);
        _grantRole(STRATEGIST_ROLE, admin);

        // 初始化策略配置
        strategies[MEVType.ARBITRAGE] = StrategyConfig({
            enabled: true,
            minProfit: 0.01 ether,
            maxGasPrice: 50 gwei,
            maxPosition: 10 ether,
            dailyLimit: 100
        });

        strategies[MEVType.LIQUIDATION] = StrategyConfig({
            enabled: true,
            minProfit: 0.1 ether,
            maxGasPrice: 100 gwei,
            maxPosition: 50 ether,
            dailyLimit: 50
        });

        strategies[MEVType.SANDWICH] = StrategyConfig({
            enabled: false,
            minProfit: 0.05 ether,
            maxGasPrice: 30 gwei,
            maxPosition: 5 ether,
            dailyLimit: 20
        });
    }

    /**
     * @dev 检测 MEV 机会（仅记录）
     */
    function detectOpportunity(
        MEVType _type,
        address _tokenA,
        address _tokenB,
        uint256 _amount,
        uint256 _expectedProfit,
        uint256 _gasEstimate
    ) external onlyRole(STRATEGIST_ROLE) returns (bytes32) {
        StrategyConfig storage config = strategies[_type];
        require(config.enabled, "Strategy disabled");
        require(_expectedProfit >= config.minProfit, "Profit too low");

        bytes32 id = keccak256(abi.encodePacked(
            _type,
            _tokenA,
            _tokenB,
            _amount,
            block.timestamp
        ));

        opportunities[id] = MEVOpportunity({
            id: id,
            mevType: _type,
            tokenA: _tokenA,
            tokenB: _tokenB,
            amount: _amount,
            expectedProfit: _expectedProfit,
            gasEstimate: _gasEstimate,
            timestamp: block.timestamp,
            executed: false
        });

        emit OpportunityDetected(id, _type, _tokenA, _tokenB, _expectedProfit);

        return id;
    }

    /**
     * @dev 执行套利
     */
    function executeArbitrage(
        address dexA,
        address dexB,
        address tokenA,
        address tokenB,
        uint256 amountIn,
        uint256 minProfit,
        bytes calldata /* _dexDataA */,
        bytes calldata /* _dexDataB */
    ) external onlyRole(EXECUTOR_ROLE) returns (uint256 profit) {
        require(authorizedDexes[dexA] && authorizedDexes[dexB], "Unauthorized DEX");
        
        _checkDailyLimit(MEVType.ARBITRAGE);

        // 记录初始余额
        uint256 balanceBefore = IERC20(tokenB).balanceOf(address(this));

        // 在 dexA 买入 tokenB
        IERC20(tokenA).safeApprove(dexA, amountIn);
        // 实际调用: _executeOnDex(dexA, _dexDataA);

        // 在 dexB 卖出 tokenB
        uint256 amountOut = IERC20(tokenB).balanceOf(address(this));
        IERC20(tokenB).safeApprove(dexB, amountOut);
        // 实际调用: _executeOnDex(dexB, _dexDataB);

        // 计算利润
        uint256 balanceAfter = IERC20(tokenB).balanceOf(address(this));
        profit = balanceAfter > balanceBefore ? balanceAfter - balanceBefore : 0;

        require(profit >= minProfit, "Insufficient profit");

        // 记录执行
        _recordExecution(
            keccak256(abi.encodePacked(dexA, dexB, block.timestamp)),
            MEVType.ARBITRAGE,
            profit,
            0,
            true,
            ""
        );

        emit OpportunityExecuted(
            keccak256(abi.encodePacked(dexA, dexB, block.timestamp)),
            profit,
            0
        );

        return profit;
    }

    /**
     * @dev 执行闪电贷套利
     */
    function executeFlashLoanArbitrage(
        address flashLoanProvider,
        address[] calldata tokens,
        uint256[] calldata amounts,
        bytes calldata params
    ) external onlyRole(EXECUTOR_ROLE) {
        // 实际实现需要集成 Aave/dYdX/Uniswap V3
        // IFlashLoan(flashLoanProvider).flashLoan(...);
    }

    /**
     * @dev 执行清算
     */
    function executeLiquidation(
        address protocol,
        address collateralAsset,
        address debtAsset,
        address user,
        uint256 debtAmount,
        bytes calldata /* _liquidationData */
    ) external onlyRole(EXECUTOR_ROLE) returns (uint256 profit) {
        _checkDailyLimit(MEVType.LIQUIDATION);

        // 实际实现需要集成 Aave/Compound 清算逻辑
        // 简化实现
        profit = debtAmount / 10; // 假设 10% 清算奖励

        _recordExecution(
            keccak256(abi.encodePacked(protocol, user, block.timestamp)),
            MEVType.LIQUIDATION,
            profit,
            0,
            true,
            ""
        );

        return profit;
    }

    /**
     * @dev 检查日限制
     */
    function _checkDailyLimit(MEVType _type) internal {
        uint256 today = block.timestamp / 1 days;
        
        if (lastExecutionDay != today) {
            dailyExecutions = 0;
            lastExecutionDay = today;
        }

        StrategyConfig storage config = strategies[_type];
        require(dailyExecutions < config.dailyLimit, "Daily limit reached");

        dailyExecutions++;
    }

    /**
     * @dev 记录执行
     */
    function _recordExecution(
        bytes32 _id,
        MEVType _type,
        uint256 _profit,
        uint256 _gasUsed,
        bool _success,
        string memory _failureReason
    ) internal {
        history.push(ExecutionRecord({
            opportunityId: _id,
            mevType: _type,
            profit: _profit,
            gasUsed: _gasUsed,
            gasPrice: tx.gasprice,
            timestamp: block.timestamp,
            success: _success,
            failureReason: _failureReason
        }));

        if (_success) {
            totalProfit += _profit;
            successfulExecutions++;
        }
        totalExecutions++;
    }

    /**
     * @dev 授权 DEX
     */
    function authorizeDex(address _dex) external onlyRole(DEFAULT_ADMIN_ROLE) {
        authorizedDexes[_dex] = true;
        emit DexAuthorized(_dex);
    }

    /**
     * @dev 更新策略配置
     */
    function updateStrategy(
        MEVType _type,
        bool _enabled,
        uint256 _minProfit,
        uint256 _maxGasPrice,
        uint256 _maxPosition,
        uint256 _dailyLimit
    ) external onlyRole(DEFAULT_ADMIN_ROLE) {
        strategies[_type] = StrategyConfig({
            enabled: _enabled,
            minProfit: _minProfit,
            maxGasPrice: _maxGasPrice,
            maxPosition: _maxPosition,
            dailyLimit: _dailyLimit
        });

        emit StrategyUpdated(_type, _enabled);
    }

    /**
     * @dev 提取利润
     */
    function withdrawProfit(address _token, uint256 _amount) external onlyRole(DEFAULT_ADMIN_ROLE) {
        IERC20(_token).safeTransfer(msg.sender, _amount);
        emit ProfitWithdrawn(_token, _amount);
    }

    /**
     * @dev 获取执行历史
     */
    function getHistory(uint256 _limit) external view returns (ExecutionRecord[] memory) {
        uint256 length = history.length;
        uint256 returnLength = _limit > length ? length : _limit;

        ExecutionRecord[] memory result = new ExecutionRecord[](returnLength);
        for (uint256 i = 0; i < returnLength; i++) {
            result[i] = history[length - returnLength + i];
        }

        return result;
    }

    /**
     * @dev 获取统计
     */
    function getStats() external view returns (
        uint256 _totalProfit,
        uint256 _totalExecutions;
        uint256 _successfulExecutions;
        uint256 _successRate
        uint256 _avgProfit
    ) {
        _totalProfit = totalProfit;
        _totalExecutions = totalExecutions;
        _successfulExecutions = successfulExecutions;
        _successRate = totalExecutions > 0 ? (successfulExecutions * 100) / totalExecutions : 0 : 0;
        _avgProfit = successfulExecutions > 0 ? totalProfit / successfulExecutions : 0 : 0;
    }

    /**
     * @dev 获取策略配置
     */
    function getStrategy(MEVType _type) external view returns (StrategyConfig memory) {
        return strategies[_type];
    }

    // 接收 ETH
    receive() external payable {}
}
