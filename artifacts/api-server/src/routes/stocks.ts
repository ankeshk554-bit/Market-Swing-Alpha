import { Router } from "express";
import { db, stocksTable } from "@workspace/db";
import { eq, and, ilike, SQL } from "drizzle-orm";
import { z } from "zod/v4";
import { ListStocksQueryParams, GetStockParams, GetStockQueryParams } from "@workspace/api-zod";
import { STOCK_UNIVERSE } from "../lib/stockUniverse.js";
import { getOrFetchStock, refreshStockData } from "../lib/dataRefresher.js";
import { fetchHistoricalBars } from "../lib/yahooFetcher.js";
import { computeAllIndicators, computeCumulativeVWAP, computeAVWAP, computeOrderFlow, computeVolumeProfile } from "../lib/indicators.js";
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

// GET /api/stocks/:symbol/orderflow
router.get("/stocks/:symbol/orderflow", async (req, res) => {
  const symbol = req.params.symbol?.toUpperCase();
  const periodParsed = GetStockQueryParams.safeParse(req.query);
  const period = (periodParsed.success ? periodParsed.data.period : "3mo") ?? "3mo";

  const stockInfo = STOCK_UNIVERSE.find(s => s.symbol === symbol);
  if (!stockInfo) {
    res.status(404).json({ error: `Stock ${symbol} not found in universe` });
    return;
  }

  const bars = await fetchHistoricalBars(stockInfo.yahooSymbol, period as "1mo" | "3mo" | "6mo" | "1y");
  if (bars.length === 0) {
    res.status(404).json({ error: "No historical data available" });
    return;
  }

  const vwapSeries = computeCumulativeVWAP(bars);
  const orderFlow = computeOrderFlow(bars);
  const volumeProfile = computeVolumeProfile(bars, 20);

  // Anchor 1: lowest low in the full period (52w-low proxy)
  let periodLowIdx = 0;
  for (let i = 1; i < bars.length; i++) {
    if (bars[i].low < bars[periodLowIdx].low) periodLowIdx = i;
  }

  // Anchor 2: most recent swing low (lowest low in last 30% of bars)
  const lookback = Math.max(1, Math.floor(bars.length * 0.3));
  let swingLowIdx = Math.max(0, bars.length - lookback);
  for (let i = swingLowIdx + 1; i < bars.length - 1; i++) {
    if (bars[i].low < bars[swingLowIdx].low) swingLowIdx = i;
  }

  const avwapPeriodLow = computeAVWAP(bars, periodLowIdx);
  const avwapSwingLow = computeAVWAP(bars, swingLowIdx);

  const lastVwap = vwapSeries[vwapSeries.length - 1];
  const currentPrice = bars[bars.length - 1].close;
  const totalBuyVol = orderFlow.reduce((s, b) => s + b.buyVolume, 0);
  const totalSellVol = orderFlow.reduce((s, b) => s + b.sellVolume, 0);
  const totalDelta = totalBuyVol - totalSellVol;
  const buyPressurePct = totalBuyVol + totalSellVol > 0 ? (totalBuyVol / (totalBuyVol + totalSellVol)) * 100 : 50;

  const recentVwaps = vwapSeries.slice(-5).map(v => v.vwap);
  const vwapSlope = recentVwaps.length >= 2 ? (recentVwaps.at(-1)! - recentVwaps[0]) / recentVwaps[0] * 100 : 0;

  const barData = bars.map((bar, i) => {
    const v = vwapSeries[i];
    return {
      date: bar.date.split("T")[0],
      close: bar.close,
      vwap: parseFloat(v.vwap.toFixed(2)),
      vwapUpper1: parseFloat(v.upper1.toFixed(2)),
      vwapLower1: parseFloat(v.lower1.toFixed(2)),
      vwapUpper2: parseFloat(v.upper2.toFixed(2)),
      vwapLower2: parseFloat(v.lower2.toFixed(2)),
      avwapPeriodLow: avwapPeriodLow[i] != null ? parseFloat((avwapPeriodLow[i] as number).toFixed(2)) : null,
      avwapSwingLow: avwapSwingLow[i] != null ? parseFloat((avwapSwingLow[i] as number).toFixed(2)) : null,
      buyVolume: orderFlow[i].buyVolume,
      sellVolume: orderFlow[i].sellVolume,
      delta: orderFlow[i].delta,
      cumulativeDelta: orderFlow[i].cumulativeDelta,
    };
  });

  res.json({
    vwap: {
      current: parseFloat(lastVwap.vwap.toFixed(2)),
      upper1: parseFloat(lastVwap.upper1.toFixed(2)),
      lower1: parseFloat(lastVwap.lower1.toFixed(2)),
      upper2: parseFloat(lastVwap.upper2.toFixed(2)),
      lower2: parseFloat(lastVwap.lower2.toFixed(2)),
      distancePct: parseFloat(((currentPrice - lastVwap.vwap) / lastVwap.vwap * 100).toFixed(2)),
      aboveVwap: currentPrice > lastVwap.vwap,
      slope: vwapSlope > 0.05 ? "rising" : vwapSlope < -0.05 ? "falling" : "flat",
    },
    avwapPeriodLow: {
      anchorDate: bars[periodLowIdx].date.split("T")[0],
      current: avwapPeriodLow[bars.length - 1] != null ? parseFloat((avwapPeriodLow[bars.length - 1] as number).toFixed(2)) : null,
      distancePct: avwapPeriodLow[bars.length - 1] != null ? parseFloat(((currentPrice - (avwapPeriodLow[bars.length - 1] as number)) / (avwapPeriodLow[bars.length - 1] as number) * 100).toFixed(2)) : null,
      aboveAvwap: avwapPeriodLow[bars.length - 1] != null ? currentPrice > (avwapPeriodLow[bars.length - 1] as number) : null,
    },
    avwapSwingLow: {
      anchorDate: bars[swingLowIdx].date.split("T")[0],
      current: avwapSwingLow[bars.length - 1] != null ? parseFloat((avwapSwingLow[bars.length - 1] as number).toFixed(2)) : null,
      distancePct: avwapSwingLow[bars.length - 1] != null ? parseFloat(((currentPrice - (avwapSwingLow[bars.length - 1] as number)) / (avwapSwingLow[bars.length - 1] as number) * 100).toFixed(2)) : null,
      aboveAvwap: avwapSwingLow[bars.length - 1] != null ? currentPrice > (avwapSwingLow[bars.length - 1] as number) : null,
    },
    bars: barData,
    volumeProfile,
    metrics: {
      totalBuyVolume: totalBuyVol,
      totalSellVolume: totalSellVol,
      totalDelta,
      buyPressurePct: parseFloat(buyPressurePct.toFixed(1)),
      vwapSignal: currentPrice > lastVwap.upper1 ? "BULLISH" : currentPrice < lastVwap.lower1 ? "BEARISH" : "NEUTRAL",
      orderFlowBias: buyPressurePct > 55 ? "BUYING" : buyPressurePct < 45 ? "SELLING" : "BALANCED",
    },
  });
});

// GET /api/stocks/:symbol/quick — works for ANY NSE stock (not just universe)
// Tries universe first, then falls back to Yahoo Finance with .NS suffix
router.get("/stocks/:symbol/quick", async (req, res) => {
  const symbol = (req.params.symbol ?? "").toUpperCase().trim();
  if (!symbol) { res.status(400).json({ error: "Symbol required" }); return; }

  const period = (req.query.period as string) ?? "3mo";

  // Check if in universe — use canonical yahoo symbol
  const universeEntry = STOCK_UNIVERSE.find(s => s.symbol === symbol);
  const yahooSym = universeEntry?.yahooSymbol ?? `${symbol}.NS`;

  const [quote, bars] = await Promise.all([
    import("../lib/yahooFetcher.js").then(m => m.fetchQuote(yahooSym)),
    fetchHistoricalBars(yahooSym, period as "1mo" | "3mo" | "6mo" | "1y"),
  ]);

  if (!quote && !bars.length) {
    res.status(404).json({ error: `Could not fetch data for ${symbol}` });
    return;
  }

  const indicators = bars.length >= 20 ? computeAllIndicators(bars) : null;

  res.json({
    symbol,
    name: quote?.longName ?? quote?.shortName ?? universeEntry?.name ?? symbol,
    exchange: universeEntry?.exchange ?? "NSE",
    sector: universeEntry?.sector ?? null,
    inUniverse: !!universeEntry,
    currentPrice: quote?.regularMarketPrice ?? bars.at(-1)?.close ?? 0,
    change: quote?.regularMarketChange ?? 0,
    changePct: quote?.regularMarketChangePercent ?? 0,
    volume: quote?.regularMarketVolume ?? 0,
    marketCap: quote?.marketCap ?? null,
    high52w: quote?.fiftyTwoWeekHigh ?? null,
    low52w: quote?.fiftyTwoWeekLow ?? null,
    history: bars,
    indicators,
  });
});

export default router;
