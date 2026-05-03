import { Router } from "express";
import { db, stocksTable } from "@workspace/db";
import { desc, asc, eq } from "drizzle-orm";
import { fetchQuote, fetchHistoricalBars } from "../lib/yahooFetcher.js";
import { INDEX_UNIVERSE, STOCK_UNIVERSE } from "../lib/stockUniverse.js";

const router = Router();

// GET /api/market/overview
router.get("/market/overview", async (req, res) => {
  // Fetch indices
  const indices = await Promise.all(
    INDEX_UNIVERSE.map(async idx => {
      const q = await fetchQuote(idx.yahooSymbol);
      if (!q) return null;
      return {
        name: idx.name,
        value: parseFloat(q.regularMarketPrice.toFixed(2)),
        change: parseFloat(q.regularMarketChange.toFixed(2)),
        changePct: parseFloat(q.regularMarketChangePercent.toFixed(2)),
        high: q.regularMarketPrice * 1.005, // approximate since not always available
        low: q.regularMarketPrice * 0.995,
      };
    })
  );

  const validIndices = indices.filter(Boolean) as NonNullable<typeof indices[0]>[];

  // Market breadth from DB
  const allStocks = await db.select({
    changePct: stocksTable.changePct,
    symbol: stocksTable.symbol,
    name: stocksTable.name,
    currentPrice: stocksTable.currentPrice,
    volume: stocksTable.volume,
  }).from(stocksTable);

  const advancers = allStocks.filter(s => (s.changePct ?? 0) > 0.1).length;
  const decliners = allStocks.filter(s => (s.changePct ?? 0) < -0.1).length;
  const unchanged = allStocks.length - advancers - decliners;

  const topGainers = [...allStocks]
    .sort((a, b) => (b.changePct ?? 0) - (a.changePct ?? 0))
    .slice(0, 5)
    .map(s => ({
      symbol: s.symbol,
      name: s.name,
      currentPrice: s.currentPrice ?? 0,
      changePct: s.changePct ?? 0,
      volume: s.volume ?? 0,
    }));

  const topLosers = [...allStocks]
    .sort((a, b) => (a.changePct ?? 0) - (b.changePct ?? 0))
    .slice(0, 5)
    .map(s => ({
      symbol: s.symbol,
      name: s.name,
      currentPrice: s.currentPrice ?? 0,
      changePct: s.changePct ?? 0,
      volume: s.volume ?? 0,
    }));

  const highVolume = [...allStocks]
    .sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0))
    .slice(0, 5)
    .map(s => ({
      symbol: s.symbol,
      name: s.name,
      currentPrice: s.currentPrice ?? 0,
      changePct: s.changePct ?? 0,
      volume: s.volume ?? 0,
    }));

  // Market status: NSE is open Mon-Fri 9:15am - 3:30pm IST
  const now = new Date();
  const istOffset = 5.5 * 60 * 60 * 1000;
  const istTime = new Date(now.getTime() + istOffset);
  const day = istTime.getUTCDay();
  const hours = istTime.getUTCHours();
  const minutes = istTime.getUTCMinutes();
  const timeInMinutes = hours * 60 + minutes;
  const marketOpen = day >= 1 && day <= 5 && timeInMinutes >= 555 && timeInMinutes <= 930;

  res.json({
    indices: validIndices,
    marketBreadth: {
      advancers,
      decliners,
      unchanged,
      advanceDeclineRatio: decliners > 0 ? parseFloat((advancers / decliners).toFixed(2)) : advancers > 0 ? 99 : 1,
    },
    topGainers,
    topLosers,
    highVolumeStocks: highVolume,
    marketStatus: marketOpen ? "OPEN" : "CLOSED",
    lastUpdated: new Date().toISOString(),
  });
});

// GET /api/market/sectors
router.get("/market/sectors", async (req, res) => {
  const allStocks = await db.select().from(stocksTable);

  const sectorMap = new Map<string, {
    changePcts: number[];
    count: number;
    advancers: number;
    decliners: number;
    signalCount: number;
  }>();

  for (const s of allStocks) {
    const sector = s.sector;
    const existing = sectorMap.get(sector) ?? { changePcts: [], count: 0, advancers: 0, decliners: 0, signalCount: 0 };
    existing.changePcts.push(s.changePct ?? 0);
    existing.count++;
    if ((s.changePct ?? 0) > 0.1) existing.advancers++;
    if ((s.changePct ?? 0) < -0.1) existing.decliners++;
    if (s.signalType) existing.signalCount++;
    sectorMap.set(sector, existing);
  }

  const sectors = Array.from(sectorMap.entries()).map(([sector, data]) => ({
    sector,
    changePct: parseFloat((data.changePcts.reduce((a, b) => a + b, 0) / data.changePcts.length).toFixed(2)),
    stockCount: data.count,
    advancers: data.advancers,
    decliners: data.decliners,
    signalCount: data.signalCount,
  })).sort((a, b) => b.changePct - a.changePct);

  res.json({ sectors, asOf: new Date().toISOString() });
});

// GET /api/market/regime  — Nifty 50 vs 20EMA regime check
router.get("/market/regime", async (_req, res) => {
  try {
    const bars = await fetchHistoricalBars("^NSEI", "3mo");
    if (!bars.length) {
      res.json({ ok: false, error: "No Nifty 50 data" });
      return;
    }
    const closes: number[] = bars.map((b: { close: number }) => b.close);
    const price = closes[closes.length - 1];

    // EMA-20
    const period = 20;
    const k = 2 / (period + 1);
    let ema = closes.slice(0, period).reduce((a: number, b: number) => a + b, 0) / period;
    for (let i = period; i < closes.length; i++) {
      ema = closes[i] * k + ema * (1 - k);
    }
    const aboveEma20 = price > ema;
    const changePct = bars.length >= 2
      ? parseFloat(((price - bars[bars.length - 2].close) / bars[bars.length - 2].close * 100).toFixed(2))
      : 0;
    const distancePct = parseFloat(((price - ema) / ema * 100).toFixed(2));

    // 5-day trend of EMA slope
    const emaValues: number[] = [];
    let runEma = closes.slice(0, period).reduce((a: number, b: number) => a + b, 0) / period;
    for (let i = period; i < closes.length; i++) {
      runEma = closes[i] * k + runEma * (1 - k);
      emaValues.push(runEma);
    }
    const emaSlope = emaValues.length >= 5
      ? ((emaValues[emaValues.length - 1] - emaValues[emaValues.length - 5]) / emaValues[emaValues.length - 5] * 100)
      : 0;

    res.json({
      ok: true,
      price: parseFloat(price.toFixed(2)),
      ema20: parseFloat(ema.toFixed(2)),
      aboveEma20,
      distancePct,
      changePct,
      emaSlope: parseFloat(emaSlope.toFixed(3)),
      signal: aboveEma20 ? "BULL" : "BEAR",
      advice: aboveEma20
        ? "Market regime: BULLISH — Safe to take long swings. Prefer Score ≥ 4 VWAP entries."
        : "Market regime: BEARISH — Avoid new longs. Reduce position sizes. Wait for Nifty reclaim of 20EMA.",
      asOf: bars[bars.length - 1].date,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: "Failed to fetch regime data" });
  }
});

export default router;
