const { ethers } = require('ethers');

/**
 * Risk Manager
 * MEV 风险管理
 */
class RiskManager {
    constructor(config) {
        this.maxPositionSize = config.maxPositionSize || 10; // ETH
        this.maxDailyLoss = config.maxDailyLoss || 1; // ETH
        this.maxGasPrice = config.maxGasPrice || 100; // Gwei
        this.maxExecutionsPerDay = config.maxExecutionsPerDay || 100;
        this.minProfitThreshold = config.minProfitThreshold || 0.01; // ETH

        this.dailyPnL = 0;
        this.dailyExecutions = 0;
        this.lastResetDate = this.getToday();
    }

    async validateExecution(executionPlan) {
        this.resetDailyIfNeeded();

        const checks = [];

        // 1. 仓位大小检查
        if (executionPlan.positionSize > this.maxPositionSize) {
            checks.push({
                valid: false,
                check: 'positionSize',
                message: `Position too large: ${executionPlan.positionSize} > ${this.maxPositionSize}`
            });
        }

        // 2. Gas 价格检查
        const gasPriceGwei = Number(ethers.formatUnits(executionPlan.gasPrice, 'gwei'));
        if (gasPriceGwei > this.maxGasPrice) {
            checks.push({
                valid: false,
                check: 'gasPrice',
                message: `Gas price too high: ${gasPriceGwei} > ${this.maxGasPrice} Gwei`
            });
        }

        // 3. 利润检查
        if (executionPlan.expectedProfit < this.minProfitThreshold) {
            checks.push({
                valid: false,
                check: 'profit',
                message: `Profit too low: ${executionPlan.expectedProfit} < ${this.minProfitThreshold}`
            });
        }

        // 4. 日损失限制
        if (this.dailyPnL < -this.maxDailyLoss) {
            checks.push({
                valid: false,
                check: 'dailyLoss',
                message: `Daily loss limit reached: ${this.dailyPnL}`
            });
        }

        // 5. 日执行次数
        if (this.dailyExecutions >= this.maxExecutionsPerDay) {
            checks.push({
                valid: false,
                check: 'dailyExecutions',
                message: `Daily execution limit reached: ${this.dailyExecutions}`
            });
        }

        // 6. 风险评分
        const riskScore = this.calculateRiskScore(executionPlan);
        if (riskScore > 0.7) {
            checks.push({
                valid: false,
                check: 'riskScore',
                message: `Risk too high: ${riskScore}`
            });
        }

        const valid = checks.every(c => c.valid !== false);

        return {
            valid,
            checks,
            riskScore,
            dailyPnL: this.dailyPnL,
            dailyExecutions: this.dailyExecutions
        };
    }

    calculateRiskScore(executionPlan) {
        let score = 0;

        // 仓位大小影响
        const positionRatio = executionPlan.positionSize / this.maxPositionSize;
        score += positionRatio * 0.3;

        // Gas 价格影响
        const gasRatio = Number(ethers.formatUnits(executionPlan.gasPrice, 'gwei')) / this.maxGasPrice;
        score += gasRatio * 0.2;

        // 利润率影响
        const profitRatio = executionPlan.expectedProfit / executionPlan.positionSize;
        score += (1 - profitRatio) * 0.2;

        // 市场波动影响（模拟）
        const volatility = 0.3; // 假设波动
        score += volatility * 0.3;

        return Math.min(score, 1);
    }

    recordExecution(profit) {
        this.resetDailyIfNeeded();
        this.dailyPnL += profit;
        this.dailyExecutions++;
    }

    resetDailyIfNeeded() {
        const today = this.getToday();
        if (today !== this.lastResetDate) {
            this.dailyPnL = 0;
            this.dailyExecutions = 0;
            this.lastResetDate = today;
        }
    }

    getToday() {
        return new Date().toISOString().split('T')[0];
    }

    getStats() {
        return {
            dailyPnL: this.dailyPnL,
            dailyExecutions: this.dailyExecutions,
            lastResetDate: this.lastResetDate,
            limits: {
                maxPositionSize: this.maxPositionSize,
                maxDailyLoss: this.maxDailyLoss,
                maxGasPrice: this.maxGasPrice,
                maxExecutionsPerDay: this.maxExecutionsPerDay,
                minProfitThreshold: this.minProfitThreshold
            }
        };
    }
}

module.exports = { RiskManager };
