const { ethers } = require('ethers');
const OpenAI = require('openai');

/**
 * Mempool Monitor
 * 实时监控待处理交易
 */
class MempoolMonitor extends EventEmitter {
    constructor(provider) {
        super();
        this.provider = provider;
        this.pendingTxs = new Map();
        this.running = false;
    }

    async start() {
        console.log('👀 Starting mempool monitor...');
        this.running = true;

        // 订阅 pending 交易
        this.provider.on('pending', async (txHash) => {
            if (!this.running) return;
            
            try {
                const tx = await this.provider.getTransaction(txHash);
                if (tx) {
                    await this.analyzeTx(tx);
                }
            } catch (error) {
                // 忽略获取失败的交易
            }
        });

        // 订阅新区块（清理）
        this.provider.on('block', (blockNumber) => {
            this.cleanup(blockNumber);
        });
    }

    stop() {
        console.log('🛑 Stopping mempool monitor...');
        this.running = false;
        this.provider.removeAllListeners('pending');
        this.provider.removeAllListeners('block');
    }

    async analyzeTx(tx) {
        // 检查是否是 DEX 交易
        const decoded = this.decodeDexTx(tx);
        
        if (!decoded) return;

        // 缓存交易
        this.pendingTxs.set(tx.hash, {
            tx,
            decoded,
            timestamp: Date.now()
        });

        // 检测 MEV 机会
        await this.detectMEV(tx, decoded);
    }

    decodeDexTx(tx) {
        if (!tx.data || tx.data.length < 4) return null;

        const selector = tx.data.slice(0, 4);
        
        // Uniswap V2/V3 selectors
        const uniswapSelectors = {
            '0x7ff36ab5': 'swapExactTokensForTokens',
            '0x18cbafe5': 'swapTokensForExactTokens',
            '0xfb3bdb41': 'swapETHForExactTokens',
            '0x8803dbee': 'swapExactTokensForTokens',
            '0x791ac947': 'swapExactETHForTokens',
            '0xc04b8d59': 'exactInput',
            '0xf28c0498': 'exactOutput'
        };

        // Uniswap V3
        this.dexSignatures.set('exactInput', '0xc04b8d59');
        this.dexSignatures.set('exactOutput', '0xf28c0498');
    }

    async start() {
        console.log('👀 Starting mempool monitor...');
        this.running = true;

        // 订阅 pending 交易
        this.provider.on('pending', async (txHash) => {
            if (!this.running) return;
            
            try {
                const tx = await this.provider.getTransaction(txHash);
                if (tx) {
                    await this.analyzeTx(tx);
                }
            } catch (error) {
                // 忽略获取失败的交易
            }
        });

        // 订阅新区块（清理）
        this.provider.on('block', (blockNumber) => {
                this.cleanup(blockNumber);
            });
        }

        stop() {
            console.log('🛑 Stopping mempool monitor...');
            this.running = false;
            this.provider.removeAllListeners('pending');
            this.provider.removeAllListeners('block');
        }

        async analyzeTx(tx) {
            // 检查是否是 DEX 交易
            const decoded = this.decodeDexTx(tx);
            
            if (!decoded) return;

            // 缓存交易
            this.pendingTxs.set(tx.hash, {
                tx,
                decoded,
                timestamp: Date.now()
            });

            // 检测 MEV 机会
            await this.detectMEV(tx, decoded);
        }

        decodeDexTx(tx) {
            if (!tx.data || tx.data.length < 4) return null;

            const selector = tx.data.slice(0, 4);
            
            // Uniswap V2/V3 selectors
            const uniswapSelectors = {
                '0x7ff36ab5': 'swapExactTokensForTokens',
                '0x18cbafe5': 'swapTokensForExactTokens',
                '0xfb3bdb41': 'swapETHForExactTokens',
                '0x8803dbee': 'swapExactTokensForTokens',
                '0x791ac947': 'swapExactETHForTokens',
                '0xc04b8d59': 'exactInput',
                '0xf28c0498': 'exactOutput'
            };

            if (uniswapSelectors[selector]) {
                return {
                    type: 'uniswap',
                    selector: selector,
                    name: uniswapSelectors[selector],
                    router: tx.to
                    amount: tx.value,
                    gasPrice: tx.gasPrice,
                    data: tx.data
                };
            }

            return null;
        }

        async detectMEV(tx, decoded) {
            // 1. 套利机会
            const arbOpportunity = await this.detectArbitrage(tx, decoded);
            if (arbOpportunity) {
                this.emit('mevOpportunity', {
                    type: 'arbitrage',
                    tx,
                    ...arbOpportunity,
                    timestamp: Date.now()
                });
            }

            // 2. 三明治机会
            const sandwichOpportunity = await this.detectSandwich(tx, decoded);
            if (sandwichOpportunity) {
                this.emit('mevOpportunity', {
                    type: 'sandwich',
                    tx,
                    ...sandwichOpportunity,
                    timestamp: Date.now()
                });
            }

            // 3. 清算机会
            const liquidationOpportunity = await this.detectLiquidation(tx, decoded);
            if (liquidationOpportunity) {
                this.emit('mevOpportunity', {
                    type: 'liquidation',
                    tx,
                    ...liquidationOpportunity,
                    timestamp: Date.now()
                });
            }
        }

        async detectArbitrage(tx, decoded) {
            // 获取价格
            const price = await this.getPrice(decoded.router);
            
            // 检查其他 DEX 价格
            const otherDexPrice = await this.getOtherDexPrice(decoded.router);
            
            // 计算价差
            const spread = Math.abs(price - otherDexPrice) / price;
            
            if (spread > 0.005) { // 0.5% 价差
                return {
                    spread,
                    estimatedProfit: tx.value * spread,
                    buyDex: price < otherDexPrice ? 'uniswap' : 'other',
                    sellDex: price < otherDexPrice ? 'other' : 'uniswap'
                };
            }

            return null;
        }

        async detectSandwich(tx, decoded) {
                // 检查交易大小
                if (tx.value < 5) return null; // 最小 5 ETH

                // 计算价格影响
                const priceImpact = await this.calculatePriceImpact(tx, decoded);
                
                if (priceImpact > 0.01) { // 1% 价格影响
                    return {
                        victimTx: tx,
                        priceImpact,
                        frontRunAmount: tx.value * 0.5,
                        backRunAmount: tx.value * 0.5
                    };
                }

                return null;
        }

        async detectLiquidation(tx, decoded) {
                // 检查是否是清算交易
                // 简化实现
                return null;
        }

        cleanup(blockNumber) {
            // 清理已确认的交易
            for (const [hash, data] of this.pendingTxs) {
                if (data.tx.blockNumber && data.tx.blockNumber <= blockNumber) {
                    this.pendingTxs.delete(hash);
                }
            }
        }

        // 辅助方法
        async getPrice(router) {
            // 获取 Uniswap 价格
            return 2000;
        }

        async getOtherDexPrice(router) {
            // 获取其他 DEX 价格
            return 2010;
        }

        async calculatePriceImpact(tx, decoded) {
            // 计算价格影响
            return 0.02;
        }
    }

    module.exports = { MempoolMonitor };
