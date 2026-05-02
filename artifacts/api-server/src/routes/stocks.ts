import { Router } from "express";
import { db, stocksTable } from "@workspace/db";
import { eq, and, ilike, SQL } from "drizzle-orm";
import { z } from "zod/v4";
import { ListStocksQueryParams, GetStockParams, GetStockQueryParams } from "@workspace/api-zod";
import { STOCK_UNIVERSE } from "../lib/stockUniverse.js";
import { getOrFetchStock, refreshStockData } from "../lib/dataRefresher.js";
import { fetchHistoricalBars } from "../lib/yahooFetcher.js";
import { computeAllIndicators } from "../lib/indicators.js";
import { detectSignals, computeSupportResistance } from "../lib/signalDetector.js";

const router = Router();

function stockToResponse(s: typeof stocksTable.$inferSelect) {
  return {
    id: s.id,
    symbol: s.symbol,
    name: s.name,
    exchange: s.exchange,
    sector: s.sector,
    currentPrice: s.currentPrice ?? 0,
    change: s.change ?? 0,
    changePct: s.changePct ?? 0,
    volume: s.volume ?? 0,
    marketCap: s.marketCap,
    high52w: s.high52w,
    low52w: s.low52w,
    indicators: {
      rsi14: s.rsi14,
      macdLine: s.macdLine,
      macdSignal: s.macdSignal,
      macdHistogram: s.macdHistogram,
      ema20: s.ema20,
      ema50: s.ema50,
      ema200: s.ema200,
      bbUpper: s.bbUpper,
      bbMiddle: s.bbMiddle,
      bbLower: s.bbLower,
      adx14: s.adx14,
      atr14: s.atr14,
      volumeRatio: s.volumeRatio,
      stochK: s.stochK,
      stochD: s.stochD,
    },
    signalType: s.signalType,
    setupName: s.setupName,
    winRate: s.winRate,
    updatedAt: s.updatedAt.toISOString(),
  };
}

// GET /api/stocks
router.get("/stocks", async (req, res) => {
  const parsed = ListStocksQueryParams.safeParse(req.query);
  const params = parsed.success ? parsed.data : { exchange: "NSE" as const, limit: 50, offset: 0 };

  const exchange = params.exchange ?? "NSE";
  const limit = Math.min(params.limit ?? 50, 200);
  const offset = params.offset ?? 0;
  const sector = params.sector;

  // Filter stock universe
  let universe = STOCK_UNIVERSE;
  if (exchange !== "ALL") universe = universe.filter(s => s.exchange === exchange);
  if (sector) universe = universe.filter(s => s.sector.toLowerCase().includes(sector.toLowerCase()));

  const total = universe.length;
  const page = universe.slice(offset, offset + limit);

  // Fetch from DB (or trigger refresh if missing/stale)
  const results = await Promise.all(
    page.map(async info => {
      const stock = await getOrFetchStock(info.symbol);
      return stock;
    })
  );

  const stocks = results.filter(Boolean).map(s => stockToResponse(s!));

  res.json({ stocks, total, offset, limit });
});

// GET /api/stocks/:symbol
router.get("/stocks/:symbol", async (req, res) => {
  const { symbol } = GetStockParams.parse({ symbol: req.params.symbol });
  const periodParsed = GetStockQueryParams.safeParse(req.query);
  const period = (periodParsed.success ? periodParsed.data.period : "3mo") ?? "3mo";

  const stockInfo = STOCK_UNIVERSE.find(s => s.symbol === symbol);
  if (!stockInfo) {
    res.status(404).json({ error: `Stock ${symbol} not found in universe` });
    return;
  }

  const stock = await getOrFetchStock(symbol);
  if (!stock) {
    res.status(404).json({ error: `Stock ${symbol} not found` });
    return;
  }

  // Fetch historical data
  const bars = await fetchHistoricalBars(stockInfo.yahooSymbol, period as "1mo" | "3mo" | "6mo" | "1y");
  const { support, resistance } = computeSupportResistance(bars);
  const indicators = computeAllIndicators(bars);
  const signals = detectSignals(bars, indicators);
  const primarySignal = signals[0];

  const atr = indicators.atr14 ?? (stock.currentPrice ?? 0) * 0.02;
  const targetPrice = primarySignal?.targetPrice ?? null;
  const stopLoss = primarySignal?.stopLoss ?? null;
  const riskRewardRatio = primarySignal?.riskRewardRatio ?? null;

  let analysis: string | null = null;
  if (primarySignal) {
    analysis = primarySignal.setupDescription;
  } else if (indicators.rsi14 !== null) {
    const rsiStatus = indicators.rsi14 < 40 ? "oversold (bullish lean)" : indicators.rsi14 > 60 ? "overbought (bearish lean)" : "neutral";
    const trendStatus = indicators.ema20 && indicators.ema50
      ? indicators.ema20 > indicators.ema50 ? "short-term uptrend" : "short-term downtrend"
      : "trend unclear";
    analysis = `RSI at ${indicators.rsi14.toFixed(1)} — ${rsiStatus}. Price in ${trendStatus}. No high-conviction swing setup at current levels. Monitor for RSI extremes or EMA crossovers.`;
  }

  res.json({
    stock: stockToResponse(stock),
    history: bars,
    supportLevel: support,
    resistanceLevel: resistance,
    targetPrice,
    stopLoss,
    riskRewardRatio,
    analysis,
  });
});

export default router;
