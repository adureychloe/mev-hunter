# MEV Hunter Agent

> 🎯 自主 MEV 搜索与提取代理

**Autonomous MEV Search & Extraction Agent**

---

## 为什么需要 MEV Hunter Agent？

- MEV 机会稍纵即逝
- 手动监控效率低
- 策略执行不够快
- 风险控制复杂
- 多链 MEV 分散

---

## 系统架构

```
┌─────────────────────────────────────────────────────────────────┐
│                     MEV Hunter Agent                            │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐             │
│  │  Mempool    │  │  Strategy   │  │  Executor   │             │
│  │  Monitor    │──▶  Engine     │──▶  Engine     │             │
│  └─────────────┘  └─────────────┘  └─────────────┘             │
│         │                │                │                      │
│         ▼                ▼                ▼                      │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐             │
│  │  AI Analyzer│  │  Risk Mgr   │  │  Flashbots  │             │
│  │             │  │             │  │  Relay      │             │
│  └─────────────┘  └─────────────┘  └─────────────┘             │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                   On-Chain Contracts                            │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐             │
│  │  MEV Vault  │  │  Strategy   │  │  Profit     │             │
│  │             │  │  Registry   │  │  Sharer     │             │
│  └─────────────┘  └─────────────┘  └─────────────┘             │
└─────────────────────────────────────────────────────────────────┘
```

---

## 核心模块

### 1. Mempool Monitor（内存池监控器）

实时监控待处理交易，识别潜在 MEV 机会。

```javascript
class MempoolMonitor {
    constructor(provider) {
        this.provider = provider;
        this.pendingTxs = new Map();
    }

    async start() {
        // 订阅 pending 交易
        this.provider.on('pending', async (txHash) => {
            const tx = await this.provider.getTransaction(txHash);
            await this.analyzeTx(tx);
        });
    }

    async analyzeTx(tx) {
        // 解析交易
        const decoded = this.decodeTx(tx);
        
        // 检测 DEX 交易
        if (this.isDEXSwap(decoded)) {
            // 计算潜在 MEV
            const mev = this.calculateMEV(decoded);
            if (mev > 0) {
                this.emit('mevOpportunity', { tx, mev, decoded });
            }
        }
    }
}
```

### 2. Strategy Engine（策略引擎）

支持多种 MEV 策略：套利、三明治、清算、跨链套利。

```javascript
class StrategyEngine {
    constructor(config) {
        this.strategies = new Map();
        this.aiAnalyzer = new AIAnalyzer(config.openaiKey);
    }

    async registerStrategy(name, strategy) {
        this.strategies.set(name, strategy);
    }

    async evaluate(mevOpportunity) {
        const results = [];
        
        for (const [name, strategy] of this.strategies) {
            // AI 辅助评估
            const aiAnalysis = await this.aiAnalyzer.analyze(
                mevOpportunity, 
                strategy
            );
            
            if (aiAnalysis.profitable) {
                results.push({
                    strategy: name,
                    profit: aiAnalysis.expectedProfit,
                    risk: aiAnalysis.risk,
                    execution: aiAnalysis.executionPlan
                });
            }
        }
        
        // 按收益排序
        return results.sort((a, b) => b.profit - a.profit);
    }
}
```

### 3. Arbitrage Strategy（套利策略）

```javascript
class ArbitrageStrategy {
    constructor(dexes) {
        this.dexes = dexes; // Uniswap, SushiSwap, Curve, etc.
    }

    async findOpportunity(tokenA, tokenB) {
        const prices = [];
        
        // 获取所有 DEX 价格
        for (const dex of this.dexes) {
            const price = await this.getPrice(dex, tokenA, tokenB);
            prices.push({ dex, price });
        }
        
        // 找到价差
        const sorted = prices.sort((a, b) => b.price - a.price);
        const buyFrom = sorted[sorted.length - 1];
        const sellTo = sorted[0];
        
        const spread = (sellTo.price - buyFrom.price) / buyFrom.price;
        
        if (spread > 0.005) { // 0.5% 最小利润
            return {
                type: 'arbitrage',
                buyDex: buyFrom.dex,
                sellDex: sellTo.dex,
                spread,
                estimatedProfit: this.calculateProfit(spread)
            };
        }
        
        return null;
    }
}
```

### 4. Sandwich Strategy（三明治策略）

```javascript
class SandwichStrategy {
    constructor(config) {
        this.minProfit = config.minProfit || 0.01; // 1% 最小利润
    }

    async detectVictim(pendingTx) {
        // 解析大额 DEX 交易
        const swap = this.decodeSwap(pendingTx);
        if (!swap || swap.amountIn < this.minAmount) return null;

        // 计算价格影响
        const priceImpact = this.calculatePriceImpact(swap);
        
        if (priceImpact > 0.01) { // 1% 价格影响
            return {
                victimTx: pendingTx,
                priceImpact,
                frontRunAmount: this.calculateFrontRun(swap),
                backRunAmount: this.calculateBackRun(swap)
            };
        }
        
        return null;
    }

    buildSandwich(opportunity) {
        // 构建前置交易
        const frontRunTx = this.buildFrontRunTx(opportunity);
        
        // 构建后置交易
        const backRunTx = this.buildBackRunTx(opportunity);
        
        return {
            frontRun: frontRunTx,
            victim: opportunity.victimTx,
            backRun: backRunTx,
            estimatedProfit: this.calculateProfit(opportunity)
        };
    }
}
```

### 5. Execution Engine（执行引擎）

通过 Flashbots Relay 提交交易，避免被抢跑。

```javascript
class ExecutionEngine {
    constructor(config) {
        this.flashbotsRelay = config.flashbotsRelay;
        this.provider = config.provider;
    }

    async executeBundle(transactions) {
        // 构建 Flashbots Bundle
        const signedBundle = await this.signBundle(transactions);
        
        // 模拟执行
        const simulation = await this.simulateBundle(signedBundle);
        
        if (!simulation.success) {
            throw new Error('Simulation failed');
        }

        // 提交到 Flashbots
        const bundleSubmission = await this.submitToFlashbots(signedBundle);
        
        return {
            bundleHash: bundleSubmission.bundleHash,
            simulation,
            status: 'submitted'
        };
    }

    async signBundle(transactions) {
        const signedTxs = [];
        
        for (const tx of transactions) {
            const signed = await this.wallet.signTransaction(tx);
            signedTxs.push(signed);
        }
        
        return signedTxs;
    }

    async submitToFlashbots(signedBundle) {
        const request = {
            jsonrpc: '2.0',
            id: 1,
            method: 'eth_sendPrivateTransaction',
            params: [{
                tx: signedBundle[0],
                maxBlockNumber: this.getNextBlockNumber(),
                preferences: {
                    fast: true
                }
            }]
        };
        
        return await this.flashbotsRelay.send(request);
    }
}
```

### 6. Risk Manager（风险管理器）

```javascript
class RiskManager {
    constructor(config) {
        this.maxPositionSize = config.maxPositionSize || 10; // ETH
        this.maxDailyLoss = config.maxDailyLoss || 1; // ETH
        this.maxGasPrice = config.maxGasPrice || 100; // Gwei
        this.dailyPnL = 0;
    }

    async validateExecution(executionPlan) {
        // 检查仓位大小
        if (executionPlan.positionSize > this.maxPositionSize) {
            return { valid: false, reason: 'Position too large' };
        }

        // 检查 Gas 价格
        if (executionPlan.gasPrice > this.maxGasPrice) {
            return { valid: false, reason: 'Gas price too high' };
        }

        // 检查日损失限制
        if (this.dailyPnL < -this.maxDailyLoss) {
            return { valid: false, reason: 'Daily loss limit reached' };
        }

        // AI 风险评估
        const riskScore = await this.assessRisk(executionPlan);
        if (riskScore > 0.7) { // 70% 风险阈值
            return { valid: false, reason: 'Risk too high' };
        }

        return { valid: true, riskScore };
    }

    async assessRisk(executionPlan) {
        // 基于历史数据的风险评估
        // 市场波动性分析
        // 流动性检查
        // 竞争对手分析
        
        return 0.3; // 示例风险分数
    }
}
```

---

## 智能合约

### MEVHunter.sol

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/**
 * @title MEVHunter
 * @dev MEV 提取核心合约
 */
contract MEVHunter is AccessControl {
    using SafeERC20 for IERC20;

    bytes32 public constant EXECUTOR_ROLE = keccak256("EXECUTOR_ROLE");

    struct MEVOpportunity {
        bytes32 id;
        address tokenA;
        address tokenB;
        uint256 profit;
        uint256 timestamp;
        bool executed;
    }

    struct ExecutionRecord {
        bytes32 opportunityId;
        uint256 profit;
        uint256 gasUsed;
        uint256 timestamp;
        bool success;
    }

    mapping(bytes32 => MEVOpportunity) public opportunities;
    mapping(address => uint256) public profits;
    ExecutionRecord[] public history;

    uint256 public totalProfit;
    uint256 public totalExecutions;

    // DEX 路由
    mapping(address => bool) public authorizedDexes;

    event OpportunityDetected(
        bytes32 indexed id,
        address tokenA,
        address tokenB,
        uint256 profit
    );
    event OpportunityExecuted(
        bytes32 indexed id,
        uint256 profit,
        uint256 gasUsed
    );
    event DexAuthorized(address indexed dex);
    event ProfitWithdrawn(address indexed token, uint256 amount);

    constructor(address admin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(EXECUTOR_ROLE, admin);
    }

    /**
     * @dev 执行套利
     */
    function executeArbitrage(
        address dexA,
        address dexB,
        address tokenA,
        address tokenB,
        uint256 amountIn
    ) external onlyRole(EXECUTOR_ROLE) returns (uint256 profit) {
        require(authorizedDexes[dexA] && authorizedDexes[dexB], "Unauthorized DEX");

        // 记录初始余额
        uint256 balanceBefore = IERC20(tokenA).balanceOf(address(this));

        // 在 dexA 买入
        _swap(dexA, tokenA, tokenB, amountIn);

        // 在 dexB 卖出
        uint256 amountOut = _swap(dexB, tokenB, tokenA, IERC20(tokenB).balanceOf(address(this)));

        // 计算利润
        profit = amountOut > balanceBefore ? amountOut - balanceBefore : 0;

        if (profit > 0) {
            totalProfit += profit;
            totalExecutions++;

            history.push(ExecutionRecord({
                opportunityId: keccak256(abi.encodePacked(dexA, dexB, block.timestamp)),
                profit: profit,
                gasUsed: 0,
                timestamp: block.timestamp,
                success: true
            }));

            emit OpportunityExecuted(
                keccak256(abi.encodePacked(dexA, dexB, block.timestamp)),
                profit,
                0
            );
        }
    }

    /**
     * @dev 执行闪电贷套利
     */
    function executeFlashLoanArbitrage(
        address flashLoanProvider,
        address token,
        uint256 amount,
        bytes calldata params
    ) external onlyRole(EXECUTOR_ROLE) {
        // 调用闪电贷
        // 实际实现需要集成 Aave/dYdX/Uniswap V3
        // 这里简化为接口调用
    }

    /**
     * @dev 内部交换函数
     */
    function _swap(
        address dex,
        address tokenIn,
        address tokenOut,
        uint256 amountIn
    ) internal returns (uint256 amountOut) {
        IERC20(tokenIn).safeApprove(dex, amountIn);
        
        // 实际 DEX 调用
        // amountOut = IDexRouter(dex).swap(...);
        
        // 简化实现
        amountOut = amountIn * 99 / 100; // 假设 1% 滑点
    }

    /**
     * @dev 授权 DEX
     */
    function authorizeDex(address dex) external onlyRole(DEFAULT_ADMIN_ROLE) {
        authorizedDexes[dex] = true;
        emit DexAuthorized(dex);
    }

    /**
     * @dev 提取利润
     */
    function withdrawProfit(address token, uint256 amount) external onlyRole(DEFAULT_ADMIN_ROLE) {
        IERC20(token).safeTransfer(msg.sender, amount);
        emit ProfitWithdrawn(token, amount);
    }

    /**
     * @dev 获取执行历史
     */
    function getHistory(uint256 limit) external view returns (ExecutionRecord[] memory) {
        uint256 length = history.length;
        uint256 returnLength = limit > length ? length : limit;
        
        ExecutionRecord[] memory result = new ExecutionRecord[](returnLength);
        for (uint256 i = 0; i < returnLength; i++) {
            result[i] = history[length - returnLength + i];
        }
        
        return result;
    }

    /**
     * @dev 获取统计数据
     */
    function getStats() external view returns (
        uint256 _totalProfit,
        uint256 _totalExecutions,
        uint256 avgProfit
    ) {
        _totalProfit = totalProfit;
        _totalExecutions = totalExecutions;
        avgProfit = totalExecutions > 0 ? totalProfit / totalExecutions : 0;
    }

    // 接收 ETH
    receive() external payable {}
}
```

---

## Agent 主程序

```javascript
const { ethers } = require('ethers');
const OpenAI = require('openai');

class MEVHunterAgent {
    constructor(config) {
        this.provider = new ethers.JsonRpcProvider(config.rpcUrl);
        this.wallet = new ethers.Wallet(config.privateKey, this.provider);
        
        this.openai = new OpenAI({
            apiKey: config.openaiKey
        });

        this.monitor = new MempoolMonitor(this.provider);
        this.strategyEngine = new StrategyEngine(config);
        this.executor = new ExecutionEngine(config);
        this.riskManager = new RiskManager(config);

        this.running = false;
        this.opportunities = [];
    }

    async start() {
        console.log('🎯 MEV Hunter Agent starting...');
        this.running = true;

        // 启动监控
        this.monitor.on('mevOpportunity', async (opp) => {
            await this.handleOpportunity(opp);
        });

        await this.monitor.start();
        console.log('👀 Monitoring mempool...');
    }

    async handleOpportunity(opportunity) {
        console.log(`\n💰 MEV Opportunity detected!`);
        console.log(`   Type: ${opportunity.type}`);
        console.log(`   Estimated Profit: ${opportunity.mev} ETH`);

        // 策略评估
        const strategies = await this.strategyEngine.evaluate(opportunity);
        
        if (strategies.length === 0) {
            console.log('   No profitable strategy found');
            return;
        }

        const bestStrategy = strategies[0];
        console.log(`   Best Strategy: ${bestStrategy.strategy}`);
        console.log(`   Expected Profit: ${bestStrategy.profit} ETH`);

        // 风险验证
        const riskCheck = await this.riskManager.validateExecution(bestStrategy);
        
        if (!riskCheck.valid) {
            console.log(`   ⚠️ Risk check failed: ${riskCheck.reason}`);
            return;
        }

        // AI 最终确认
        const aiConfirm = await this.aiConfirm(opportunity, bestStrategy);
        
        if (!aiConfirm.proceed) {
            console.log(`   🤖 AI rejected: ${aiConfirm.reason}`);
            return;
        }

        // 执行
        try {
            const result = await this.executor.executeBundle(bestStrategy.execution);
            console.log(`   ✅ Executed! Profit: ${result.profit} ETH`);
            
            // 更新统计
            this.riskManager.dailyPnL += result.profit;
        } catch (error) {
            console.log(`   ❌ Execution failed: ${error.message}`);
            this.riskManager.dailyPnL -= bestStrategy.gasCost;
        }
    }

    async aiConfirm(opportunity, strategy) {
        const prompt = `
You are an MEV risk analyst. Analyze this MEV opportunity:

Opportunity:
${JSON.stringify(opportunity, null, 2)}

Strategy:
${JSON.stringify(strategy, null, 2)}

Market Conditions:
- Gas Price: ${await this.getGasPrice()} Gwei
- Block Number: ${await this.getBlockNumber()}
- Recent MEV Activity: ${this.getRecentActivity()}

Decide whether to proceed. Respond with JSON:
{
    "proceed": boolean,
    "confidence": 0-100,
    "reason": "explanation",
    "risks": ["risk1", "risk2"],
    "suggestions": ["suggestion1"]
}
`;

        const response = await this.openai.chat.completions.create({
            model: "gpt-4",
            messages: [
                {
                    role: "system",
                    content: "You are a conservative MEV risk analyst. Prioritize capital preservation."
                },
                {
                    role: "user",
                    content: prompt
                }
            ],
            temperature: 0.3
        });

        return JSON.parse(response.choices[0].message.content);
    }

    stop() {
        console.log('🛑 MEV Hunter Agent stopping...');
        this.running = false;
        this.monitor.stop();
    }
}

// 启动
async function main() {
    const agent = new MEVHunterAgent({
        rpcUrl: process.env.ETH_RPC_URL,
        privateKey: process.env.PRIVATE_KEY,
        openaiKey: process.env.OPENAI_KEY,
        flashbotsRelay: process.env.FLASHBOTS_RELAY
    });

    await agent.start();
}

if (require.main === module) {
    main().catch(console.error);
}

module.exports = { MEVHunterAgent };
```

---

## 配置文件

### config/strategies.json

```json
{
    "arbitrage": {
        "enabled": true,
        "minProfit": "0.01",
        "maxGasPrice": 50,
        "dexes": ["uniswap", "sushiswap", "curve", "balancer"]
    },
    "sandwich": {
        "enabled": false,
        "minVictimSize": "5",
        "maxPriceImpact": 0.05
    },
    "liquidation": {
        "enabled": true,
        "protocols": ["aave", "compound", "maker"],
        "minProfit": "0.1"
    },
    "crossChain": {
        "enabled": false,
        "chains": ["ethereum", "polygon", "arbitrum"],
        "minProfit": "0.5"
    }
}
```

---

## 前端功能

- 📊 实时 MEV 监控
- 💰 收益仪表板
- 📈 策略配置
- 📜 执行历史
- ⚠️ 风险警报
- 🔔 Telegram 通知

---

## 技术栈

- **合约**: Solidity + Hardhat
- **Agent**: Node.js + ethers.js + OpenAI
- **MEV**: Flashbots Relay
- **DEX**: Uniswap/SushiSwap/Curve
- **前端**: Next.js + wagmi

---

## 黑客松信息

- **赛道**: MEV / Infrastructure
- **创新点**: AI 驱动 MEV 检测 + 自动风控
- **演示**: 内存池监控 → 机会检测 → Flashbots 执行

---

## 安全机制

- ✅ Flashbots 私有交易
- ✅ 风险限制
- ✅ 模拟执行
- ✅ AI 确认
- ✅ 损失限制

---

## License

MIT
