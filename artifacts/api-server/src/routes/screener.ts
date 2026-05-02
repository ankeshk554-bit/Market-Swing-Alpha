import { Router } from "express";
import { db, stocksTable, screenerPresetsTable } from "@workspace/db";
import { and, gte, lte, gt, eq, SQL, isNotNull } from "drizzle-orm";
import { RunScreenerBody } from "@workspace/api-zod";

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
