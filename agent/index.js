const { ethers } = require('ethers');
const { MempoolMonitor } = require('./monitor/mempool');
const { StrategyEngine } = require('./strategies');
const { RiskManager } = require('./risk/manager');
const OpenAI = require('openai');
const EventEmitter = require('events');

/**
 * MEV Hunter Agent
 * 自主 MEV 搜索与提取代理
 */
class MEVHunterAgent extends EventEmitter {
    constructor(config) {
        super();
        
        this.config = config;
        this.provider = new ethers.JsonRpcProvider(config.rpcUrl);
        this.wallet = new ethers.Wallet(config.privateKey, this.provider);
        
        this.openai = new OpenAI({
            apiKey: config.openaiKey
        });

        // 组件
        this.monitor = new MempoolMonitor(this.provider);
        this.strategyEngine = new StrategyEngine(config);
        this.riskManager = new RiskManager(config.risk || {});

        // 状态
        this.running = false;
        this.opportunities = [];
        this.stats = {
            totalOpportunities: 0,
            totalExecutions: 0,
            successfulExecutions: 0,
            totalProfit: 0,
            totalGasUsed: 0
        };
    }

    async start() {
        console.log('🎯 MEV Hunter Agent starting...');
        console.log(`   Address: ${this.wallet.address}`);
        
        this.running = true;

        // 设置事件监听
        this.setupEventListeners();

        // 启动监控
        await this.monitor.start();

        console.log('✅ MEV Hunter Agent running');
        this.emit('started');
    }

    stop() {
        console.log('🛑 MEV Hunter Agent stopping...');
        this.running = false;
        this.monitor.stop();
        this.emit('stopped');
    }

    setupEventListeners() {
        // MEV 机会检测
        this.monitor.on('mevOpportunity', async (opportunity) => {
            await this.handleOpportunity(opportunity);
        });

        // 潜在受害者（三明治）
        this.monitor.on('potentialVictim', async (victim) => {
            await this.handleVictim(victim);
        });
    }

    async handleOpportunity(opportunity) {
        console.log(`\n💰 MEV Opportunity detected!`);
        console.log(`   Type: ${opportunity.type}`);
        console.log(`   Time: ${new Date().toISOString()}`);

        this.stats.totalOpportunities++;

        // 策略评估
        const strategies = await this.strategyEngine.evaluate(opportunity);
        
        if (strategies.length === 0) {
            console.log('   ❌ No profitable strategy found');
            return;
        }

        const bestStrategy = strategies[0];
        console.log(`   Best Strategy: ${bestStrategy.strategy}`);
        console.log(`   Expected Profit: ${bestStrategy.profit} ETH`);
        console.log(`   Risk: ${bestStrategy.risk}`);
        console.log(`   Confidence: ${bestStrategy.confidence}%`);

        // 风险验证
        const riskCheck = await this.riskManager.validateExecution({
            positionSize: opportunity.amount || 1,
            gasPrice: opportunity.tx?.gasPrice || 0,
            expectedProfit: bestStrategy.profit
        });

        if (!riskCheck.valid) {
            console.log(`   ⚠️ Risk check failed: ${riskCheck.checks.find(c => !c.valid)?.message}`);
            return;
        }

        // AI 最终确认
        const aiConfirm = await this.aiConfirm(opportunity, bestStrategy, riskCheck);
        
        if (!aiConfirm.proceed) {
            console.log(`   🤖 AI rejected: ${aiConfirm.reason}`);
            return;
        }

        // 执行
        await this.execute(opportunity, bestStrategy);
    }

    async handleVictim(victim) {
        // 三明治策略处理
        if (!this.strategyEngine.strategies.get('sandwich')?.enabled) {
            return;
        }

        console.log(`\n🥪 Potential sandwich victim detected`);
        console.log(`   Amount: ${ethers.formatEther(victim.amount)} ETH`);

        // 评估三明治机会
        const strategies = await this.strategyEngine.evaluate({
            ...victim,
            type: 'sandwich'
        });

        if (strategies.length > 0) {
            await this.handleOpportunity({
                ...victim,
                type: 'sandwich',
                strategies
            });
        }
    }

    async aiConfirm(opportunity, strategy, riskCheck) {
        const prompt = `
You are a conservative MEV risk analyst. Analyze this execution:

Opportunity:
- Type: ${opportunity.type}
- Amount: ${opportunity.amount || 'N/A'}

Strategy:
- Name: ${strategy.strategy}
- Expected Profit: ${strategy.profit} ETH
- Risk Score: ${strategy.risk}
- Confidence: ${strategy.confidence}%

Risk Check:
- Valid: ${riskCheck.valid}
- Risk Score: ${riskCheck.riskScore}
- Daily PnL: ${riskCheck.dailyPnL}
- Daily Executions: ${riskCheck.dailyExecutions}

Decide whether to proceed. Respond with JSON:
{
    "proceed": boolean,
    "confidence": 0-100,
    "reason": "explanation",
    "risks": ["risk1"],
    "suggestions": ["suggestion1"]
}
`;

        try {
            const response = await this.openai.chat.completions.create({
                model: "gpt-4",
                messages: [
                    {
                        role: "system",
                        content: "You are a conservative MEV risk analyst. Prioritize capital preservation over profit."
                    },
                    {
                        role: "user",
                        content: prompt
                    }
                ],
                temperature: 0.3
            });

            return JSON.parse(response.choices[0].message.content);
        } catch (error) {
            console.error('AI confirm error:', error.message);
            return {
                proceed: false,
                confidence: 0,
                reason: 'AI analysis failed'
            };
        }
    }

    async execute(opportunity, strategy) {
        console.log(`\n📤 Executing ${strategy.strategy}...`);
        
        this.stats.totalExecutions++;

        try {
            // 构建交易
            const tx = await this.buildExecutionTx(opportunity, strategy);
            
            // 模拟执行
            const simulation = await this.simulateExecution(tx);
            
            if (!simulation.success) {
                throw new Error(`Simulation failed: ${simulation.error}`);
            }

            // 提交交易（通过 Flashbots）
            const result = await this.submitToFlashbots(tx);
            
            // 更新统计
            const profit = simulation.profit || 0;
            this.stats.successfulExecutions++;
            this.stats.totalProfit += profit;
            this.riskManager.recordExecution(profit);

            console.log(`   ✅ Executed successfully`);
            console.log(`   Profit: ${profit} ETH`);
            console.log(`   Tx: ${result.hash}`);

            this.emit('execution', {
                success: true,
                profit,
                tx: result.hash
            });

        } catch (error) {
            console.log(`   ❌ Execution failed: ${error.message}`);
            
            this.riskManager.recordExecution(-0.01); // 假设 Gas 损失

            this.emit('execution', {
                success: false,
                error: error.message
            });
        }
    }

    async buildExecutionTx(opportunity, strategy) {
        // 根据策略类型构建交易
        const tx = {
            to: this.config.mevHunterContract,
            data: '0x',
            value: 0,
            gasLimit: 500000,
            gasPrice: opportunity.tx?.gasPrice || ethers.parseUnits('20', 'gwei')
        };

        return tx;
    }

    async simulateExecution(tx) {
        // 模拟执行
        // 实际应使用 Flashbots 模拟
        return {
            success: true,
            profit: 0.05 // 模拟利润
        };
    }

    async submitToFlashbots(tx) {
        // 提交到 Flashbots
        // 实际应使用 Flashbots Relay
        const signedTx = await this.wallet.signTransaction(tx);
        
        return {
            hash: '0x' + '0'.repeat(64),
            signedTx
        };
    }

    getStats() {
        return {
            ...this.stats,
            risk: this.riskManager.getStats(),
            pendingTxs: this.monitor.getPendingCount(),
            successRate: this.stats.totalExecutions > 0
                ? (this.stats.successfulExecutions / this.stats.totalExecutions * 100).toFixed(2) + '%'
                : '0%'
        };
    }
}

// 启动脚本
async function main() {
    const agent = new MEVHunterAgent({
        rpcUrl: process.env.ETH_RPC_URL || 'https://eth-mainnet.g.alchemy.com/v2/demo',
        privateKey: process.env.PRIVATE_KEY,
        openaiKey: process.env.OPENAI_KEY,
        mevHunterContract: process.env.MEV_HUNTER_CONTRACT,
        risk: {
            maxPositionSize: 10,
            maxDailyLoss: 1,
            maxGasPrice: 50,
            maxExecutionsPerDay: 100,
            minProfitThreshold: 0.01
        }
    });

    // 事件监听
    agent.on('started', () => {
        console.log('🚀 Agent started');
    });

    agent.on('execution', (result) => {
        if (result.success) {
            console.log(`💰 Profit: ${result.profit} ETH`);
        }
    });

    // 启动
    await agent.start();

    // 定时打印统计
    setInterval(() => {
        console.log('\n📊 Stats:', agent.getStats());
    }, 60000);

    // 优雅关闭
    process.on('SIGINT', () => {
        agent.stop();
        process.exit(0);
    });
}

if (require.main === module) {
    main().catch(console.error);
}

module.exports = { MEVHunterAgent };
