import { Router } from "express";
import { db, stocksTable, screenerPresetsTable } from "@workspace/db";
import { and, gte, lte, gt, eq, SQL } from "drizzle-orm";
import { RunScreenerBody } from "@workspace/api-zod";
import { STOCK_UNIVERSE } from "../lib/stockUniverse.js";
import { fetchHistoricalBars } from "../lib/yahooFetcher.js";
import { computeCumulativeVWAP, computeAVWAP, computeOrderFlow } from "../lib/indicators.js";
import { refreshStaleStocks } from "../lib/dataRefresher.js";

const router = Router();

// ─── VWAP Scan Cache ─────────────────────────────────────────────────────────

interface VWAPScanEntry {
  symbol: string; name: string; sector: string; exchange: string;
  currentPrice: number;
  vwap: number; vwapUpper1: number; vwapLower1: number;
  distancePct: number; aboveVwap: boolean;
  slope: "rising" | "falling" | "flat";
  orderFlowBias: "BUYING" | "SELLING" | "BALANCED";
  buyPressurePct: number;
  vwapSignal: "BULLISH" | "NEUTRAL" | "BEARISH";
  avwapPeriodLow: number | null;
  avwapPeriodLowDist: number | null;
  isPullback: boolean;
  score: number;
  // Multi-timeframe VWAP alignment
  weeklyVwap: number | null;
  monthlyVwap: number | null;
  aboveWeeklyVwap: boolean | null;
  aboveMonthlyVwap: boolean | null;
  mtfAlignment: "FULL" | "PARTIAL" | "NONE";
  mtfScore: number; // 0-3: how many timeframes (daily/weekly/monthly) price is above VWAP
}

let vwapCache: { data: VWAPScanEntry[]; expiresAt: number } | null = null;
const VWAP_TTL = 30 * 60 * 1000;

async function withConcurrency<T>(tasks: (() => Promise<T>)[], limit: number): Promise<(T | null)[]> {
  const results: (T | null)[] = new Array(tasks.length).fill(null);
  let idx = 0;
  async function worker() {
    while (idx < tasks.length) {
      const i = idx++;
      try { results[i] = await tasks[i](); } catch { results[i] = null; }
    }
  }
  await Promise.all(Array.from({ length: limit }, worker));
  return results;
}

// ─── MTF anchor helpers ───────────────────────────────────────────────────────

function getWeeklyAnchorIndex(bars: { date: string }[]): number {
  const now = new Date();
  const dow = now.getDay(); // 0=Sun
  const daysSinceMonday = dow === 0 ? 6 : dow - 1;
  const weekStart = new Date(now);
  weekStart.setDate(now.getDate() - daysSinceMonday);
  weekStart.setHours(0, 0, 0, 0);
  const idx = bars.findIndex(b => new Date(b.date) >= weekStart);
  return idx >= 0 ? idx : bars.length - 1;
}

function getMonthlyAnchorIndex(bars: { date: string }[]): number {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const idx = bars.findIndex(b => new Date(b.date) >= monthStart);
  return idx >= 0 ? idx : bars.length - 1;
}

// ─── Main scan ────────────────────────────────────────────────────────────────

export type { VWAPScanEntry };
export async function runVWAPScan(): Promise<VWAPScanEntry[]> {
  if (vwapCache && Date.now() < vwapCache.expiresAt) return vwapCache.data;

  const tasks = STOCK_UNIVERSE.map(info => async (): Promise<VWAPScanEntry | null> => {
    const bars = await fetchHistoricalBars(info.yahooSymbol, "3mo");
    if (bars.length < 10) return null;

    const vwapSeries = computeCumulativeVWAP(bars);
    const orderFlow = computeOrderFlow(bars);

    let periodLowIdx = 0;
    for (let i = 1; i < bars.length; i++) {
      if (bars[i].low < bars[periodLowIdx].low) periodLowIdx = i;
    }
    const avwapPL = computeAVWAP(bars, periodLowIdx);

    // ── Multi-timeframe anchored VWAPs ────────────────────────────────────────
    const weeklyAnchorIdx  = getWeeklyAnchorIndex(bars);
    const monthlyAnchorIdx = getMonthlyAnchorIndex(bars);

    const avwapWeekly  = computeAVWAP(bars, weeklyAnchorIdx);
    const avwapMonthly = computeAVWAP(bars, monthlyAnchorIdx);

    const weeklyVwap  = avwapWeekly[bars.length - 1]  as number | null;
    const monthlyVwap = avwapMonthly[bars.length - 1] as number | null;

    const lastVwap = vwapSeries[vwapSeries.length - 1];
    const lastPrice = bars[bars.length - 1].close;
    const totalBuy = orderFlow.reduce((s, b) => s + b.buyVolume, 0);
    const totalSell = orderFlow.reduce((s, b) => s + b.sellVolume, 0);
    const buyPct = totalBuy + totalSell > 0 ? (totalBuy / (totalBuy + totalSell)) * 100 : 50;

    const recentVwaps = vwapSeries.slice(-5).map(v => v.vwap);
    const vwapSlope = recentVwaps.length >= 2 ? (recentVwaps.at(-1)! - recentVwaps[0]) / recentVwaps[0] * 100 : 0;
    const slope: "rising" | "falling" | "flat" = vwapSlope > 0.05 ? "rising" : vwapSlope < -0.05 ? "falling" : "flat";

    const distancePct = (lastPrice - lastVwap.vwap) / lastVwap.vwap * 100;
    const orderFlowBias: "BUYING" | "SELLING" | "BALANCED" = buyPct > 55 ? "BUYING" : buyPct < 45 ? "SELLING" : "BALANCED";
    const vwapSignal: "BULLISH" | "NEUTRAL" | "BEARISH" = lastPrice > lastVwap.upper1 ? "BULLISH" : lastPrice < lastVwap.lower1 ? "BEARISH" : "NEUTRAL";
    const avwapPlCurrent = avwapPL[bars.length - 1] as number | null;
    const avwapPlDist = avwapPlCurrent != null ? (lastPrice - avwapPlCurrent) / avwapPlCurrent * 100 : null;

    // MTF alignment
    const aboveDaily   = lastPrice > lastVwap.vwap;
    const aboveWeekly  = weeklyVwap  != null ? lastPrice > weeklyVwap  : null;
    const aboveMonthly = monthlyVwap != null ? lastPrice > monthlyVwap : null;

    const mtfScore =
      (aboveDaily   ? 1 : 0) +
      (aboveWeekly  === true ? 1 : 0) +
      (aboveMonthly === true ? 1 : 0);

    const mtfAlignment: "FULL" | "PARTIAL" | "NONE" =
      mtfScore === 3 ? "FULL" : mtfScore >= 1 ? "PARTIAL" : "NONE";

    // VWAP Pullback: price pulled back into 0–2.5% above VWAP after being higher,
    // with rising/flat slope and buying pressure — classic support retest entry
    const isPullback =
      distancePct >= 0 && distancePct <= 2.5 &&
      (slope === "rising" || slope === "flat") &&
      buyPct > 50;

    // Composite score: higher = better VWAP setup for long trades
    const score =
      (aboveDaily ? 2 : -2) +
      (slope === "rising" ? 1 : slope === "falling" ? -1 : 0) +
      (orderFlowBias === "BUYING" ? 1 : orderFlowBias === "SELLING" ? -1 : 0) +
      (Math.abs(distancePct) < 1.5 ? 1 : 0) + // near VWAP = pullback opportunity
      (isPullback ? 1 : 0) +                    // extra point for pullback setup
      (mtfAlignment === "FULL" ? 1 : 0);        // bonus for full multi-TF alignment

    return {
      symbol: info.symbol, name: info.name, sector: info.sector, exchange: info.exchange,
      currentPrice: parseFloat(lastPrice.toFixed(2)),
      vwap: parseFloat(lastVwap.vwap.toFixed(2)),
      vwapUpper1: parseFloat(lastVwap.upper1.toFixed(2)),
      vwapLower1: parseFloat(lastVwap.lower1.toFixed(2)),
      distancePct: parseFloat(distancePct.toFixed(2)),
      aboveVwap: aboveDaily,
      slope,
      orderFlowBias,
      buyPressurePct: parseFloat(buyPct.toFixed(1)),
      vwapSignal,
      avwapPeriodLow: avwapPlCurrent != null ? parseFloat(avwapPlCurrent.toFixed(2)) : null,
      avwapPeriodLowDist: avwapPlDist != null ? parseFloat(avwapPlDist.toFixed(2)) : null,
      isPullback,
      score,
      weeklyVwap:  weeklyVwap  != null ? parseFloat(weeklyVwap.toFixed(2))  : null,
      monthlyVwap: monthlyVwap != null ? parseFloat(monthlyVwap.toFixed(2)) : null,
      aboveWeeklyVwap:  aboveWeekly,
      aboveMonthlyVwap: aboveMonthly,
      mtfAlignment,
      mtfScore,
    };
  });

  const raw = await withConcurrency(tasks, 5);
  const results = raw.filter((r): r is VWAPScanEntry => r !== null);
  results.sort((a, b) => b.score - a.score);
  vwapCache = { data: results, expiresAt: Date.now() + VWAP_TTL };
  return results;
}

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

// GET /api/screener/vwap-scan
router.get("/screener/vwap-scan", async (req, res) => {
  refreshStaleStocks().catch(() => {});
  const results = await runVWAPScan();
  res.json({ results, scannedAt: new Date().toISOString(), cached: !!(vwapCache && Date.now() < vwapCache.expiresAt - VWAP_TTL + 1000) });
});

// GET /api/screener/rr-heatmap — Risk:Reward scatter data from VWAP bands + 52w position
router.get("/screener/rr-heatmap", async (_req, res) => {
  refreshStaleStocks().catch(() => {});
  const scan = await runVWAPScan();

  // Join with stocks table for 52w high/low
  const symbols = scan.map(s => s.symbol);
  const stockRows = symbols.length > 0
    ? await db.select({ symbol: stocksTable.symbol, high52w: stocksTable.high52w, low52w: stocksTable.low52w })
        .from(stocksTable)
    : [];
  const stock52w = new Map(stockRows.map(r => [r.symbol, { high52w: r.high52w ?? null, low52w: r.low52w ?? null }]));

  const points = scan
    .map(entry => {
      const price    = entry.currentPrice;
      const upper    = entry.vwapUpper1;
      const lower    = entry.vwapLower1;
      const band     = upper - lower;
      if (band <= 0 || lower <= 0) return null;

      // Risk = distance down to lower VWAP band (%)
      const risk     = parseFloat(((price - lower) / price * 100).toFixed(2));
      // Reward = distance up to upper VWAP band (%)
      const reward   = parseFloat(((upper - price) / price * 100).toFixed(2));
      const rrRatio  = risk > 0 ? parseFloat((reward / risk).toFixed(2)) : 0;

      // 52-week position (0 = at 52w low, 100 = at 52w high)
      const s52      = stock52w.get(entry.symbol);
      const high52w  = s52?.high52w ?? null;
      const low52w   = s52?.low52w  ?? null;
      const range52w = (high52w !== null && low52w !== null) ? high52w - low52w : 0;
      const pos52w   = range52w > 0 ? parseFloat(((price - low52w!) / range52w * 100).toFixed(1)) : 50;
      const distToHigh52w = high52w ? parseFloat(((high52w - price) / price * 100).toFixed(1)) : null;

      return {
        symbol:        entry.symbol,
        name:          entry.name,
        sector:        entry.sector,
        price,
        vwap:          entry.vwap,
        risk,
        reward,
        rrRatio,
        score:         entry.score,
        vwapSignal:    entry.vwapSignal,
        slope:         entry.slope,
        isPullback:    entry.isPullback,
        orderFlowBias: entry.orderFlowBias,
        mtfAlignment:  entry.mtfAlignment,
        pos52w,
        distToHigh52w,
        high52w,
        low52w,
      };
    })
    .filter((p): p is NonNullable<typeof p> => p !== null && p.risk > 0 && p.reward > 0)
    .sort((a, b) => b.rrRatio - a.rrRatio);

  res.json({ points, count: points.length, scannedAt: new Date().toISOString() });
});

// POST /api/screener/run
router.post("/screener/run", async (req, res) => {
  const body = RunScreenerBody.parse(req.body);

  const conditions: SQL[] = [];

  if (body.exchange && body.exchange !== "ALL") {
    conditions.push(eq(stocksTable.exchange, body.exchange));
  }
  if (body.rsiMin !== null && body.rsiMin !== undefined) {
    conditions.push(gte(stocksTable.rsi14, body.rsiMin));
  }
  if (body.rsiMax !== null && body.rsiMax !== undefined) {
    conditions.push(lte(stocksTable.rsi14, body.rsiMax));
  }
  if (body.minVolumeFactor !== null && body.minVolumeFactor !== undefined) {
    conditions.push(gte(stocksTable.volumeRatio, body.minVolumeFactor));
  }
  if (body.minAdx !== null && body.minAdx !== undefined) {
    conditions.push(gte(stocksTable.adx14, body.minAdx));
  }
  if (body.macdCrossover === true) {
    conditions.push(gt(stocksTable.macdHistogram, 0));
  }
  if (body.minWinRate !== null && body.minWinRate !== undefined) {
    conditions.push(gte(stocksTable.winRate, body.minWinRate));
  }

  let stocks = conditions.length > 0
    ? await db.select().from(stocksTable).where(and(...conditions))
    : await db.select().from(stocksTable);

  // Sector filter (in-memory)
  if (body.sectors && body.sectors.length > 0) {
    const lowerSectors = body.sectors.map(s => s.toLowerCase());
    stocks = stocks.filter(s => lowerSectors.includes(s.sector.toLowerCase()));
  }

  // Price above EMA filter (in-memory)
  if (body.priceAboveEma) {
    stocks = stocks.filter(s => {
      const price = s.currentPrice ?? 0;
      if (body.priceAboveEma === "EMA20") return s.ema20 !== null && price > s.ema20;
      if (body.priceAboveEma === "EMA50") return s.ema50 !== null && price > s.ema50;
      if (body.priceAboveEma === "EMA200") return s.ema200 !== null && price > s.ema200;
      return true;
    });
  }

  // BB breakout filter (in-memory)
  if (body.bbBreakout === true) {
    stocks = stocks.filter(s => s.bbUpper !== null && s.currentPrice !== null && s.currentPrice >= s.bbUpper * 0.998);
  }

  res.json({
    results: stocks.map(stockToResponse),
    totalMatched: stocks.length,
    criteria: body,
    runAt: new Date().toISOString(),
  });
});

// GET /api/screener/presets
router.get("/screener/presets", async (req, res) => {
  refreshStaleStocks().catch(() => {});
  const presets = await db.select().from(screenerPresetsTable);
  res.json({
    presets: presets.map(p => ({
      id: p.id,
      name: p.name,
      description: p.description,
      criteria: p.criteria,
      historicalWinRate: p.historicalWinRate,
      avgReturn: p.avgReturn,
      avgHoldingDays: p.avgHoldingDays,
    })),
  });
});

export default router;
