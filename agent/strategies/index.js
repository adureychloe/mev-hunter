const { ethers } = require('ethers');
const OpenAI = require('openai');

/**
 * Strategy Engine
 * MEV 策略评估与选择
 */
class StrategyEngine {
    constructor(config) {
        this.config = config;
        this.openai = new OpenAI({ apiKey: config.openaiKey });
        this.strategies = new Map();
        
        // 注册策略
        this.registerBuiltinStrategies();
    }

    registerBuiltinStrategies() {
        this.strategies.set('arbitrage', {
            name: 'Arbitrage',
            enabled: true,
            minProfit: 0.01,
            maxGasPrice: 50,
            evaluate: this.evaluateArbitrage.bind(this)
        });

        this.strategies.set('sandwich', {
            name: 'Sandwich',
            enabled: false, // 默认禁用
            minProfit: 0.05,
            maxGasPrice: 30,
            evaluate: this.evaluateSandwich.bind(this)
        });

        this.strategies.set('liquidation', {
            name: 'Liquidation',
            enabled: true,
            minProfit: 0.1,
            maxGasPrice: 100,
            evaluate: this.evaluateLiquidation.bind(this)
        });
    }

    async evaluate(opportunity) {
        const results = [];

        for (const [name, strategy] of this.strategies) {
            if (!strategy.enabled) continue;

            try {
                const result = await strategy.evaluate(opportunity);
                
                if (result && result.profit > strategy.minProfit) {
                    // AI 辅助评估
                    const aiAnalysis = await this.aiAnalyze(opportunity, result);
                    
                    results.push({
                        strategy: name,
                        profit: result.profit,
                        risk: aiAnalysis.risk,
                        confidence: aiAnalysis.confidence,
                        execution: result.execution,
                        reason: aiAnalysis.reason
                    });
                }
            } catch (error) {
                console.error(`Strategy ${name} error:`, error.message);
            }
        }

        // 按收益排序
        return results.sort((a, b) => b.profit - a.profit);
    }

    async evaluateArbitrage(opportunity) {
        // 简化的套利评估
        const profit = opportunity.mev || 0;
        
        if (profit < 0.01) return null;

        return {
            profit,
            execution: {
                type: 'arbitrage',
                steps: [
                    { action: 'buy', dex: 'uniswap', token: 'A' },
                    { action: 'sell', dex: 'sushiswap', token: 'A' }
                ]
            }
        };
    }

    async evaluateSandwich(opportunity) {
        // 简化的三明治评估
        if (opportunity.type !== 'large_swap') return null;

        const priceImpact = 0.02; // 假设 2% 价格影响
        const profit = opportunity.amount * priceImpact * 0.5;

        if (profit < 0.05) return null;

        return {
            profit,
            execution: {
                type: 'sandwich',
                frontRun: { amount: opportunity.amount * 0.5 },
                victimTx: opportunity.tx.hash,
                backRun: { amount: opportunity.amount * 0.5 }
            }
        };
    }

    async evaluateLiquidation(opportunity) {
        // 简化的清算评估
        if (opportunity.type !== 'liquidation') return null;

        const profit = opportunity.reward || 0;

        if (profit < 0.1) return null;

        return {
            profit,
            execution: {
                type: 'liquidation',
                protocol: opportunity.protocol,
                user: opportunity.user
            }
        };
    }

    async aiAnalyze(opportunity, strategyResult) {
        const prompt = `
Analyze this MEV opportunity:

Opportunity:
${JSON.stringify(opportunity, null, 2)}

Strategy Result:
${JSON.stringify(strategyResult, null, 2)}

Provide analysis as JSON:
{
    "risk": 0-100,
    "confidence": 0-100,
    "reason": "explanation",
    "warnings": ["warning1"],
    "recommendations": ["rec1"]
}
`;

        try {
            const response = await this.openai.chat.completions.create({
                model: "gpt-4",
                messages: [
                    {
                        role: "system",
                        content: "You are a conservative MEV analyst. Prioritize risk management."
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
            return {
                risk: 50,
                confidence: 50,
                reason: 'AI analysis failed'
            };
        }
    }

    enableStrategy(name) {
        const strategy = this.strategies.get(name);
        if (strategy) {
            strategy.enabled = true;
        }
    }

    disableStrategy(name) {
        const strategy = this.strategies.get(name);
        if (strategy) {
            strategy.enabled = false;
        }
    }
}

module.exports = { StrategyEngine };
