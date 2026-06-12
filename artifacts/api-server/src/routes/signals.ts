import { Router } from "express";
import { db, signalsTable, stocksTable } from "@workspace/db";
import { eq, and, gte, desc } from "drizzle-orm";
import { ListSignalsQueryParams } from "@workspace/api-zod";
import { refreshStaleStocks } from "../lib/dataRefresher.js";

const router = Router();

function signalToResponse(s: typeof signalsTable.$inferSelect) {
  return {
    id: s.id,
    symbol: s.symbol,
    name: s.name,
    exchange: s.exchange,
    sector: s.sector,
    currentPrice: s.currentPrice,
    signalType: s.signalType,
    setupName: s.setupName,
    setupDescription: s.setupDescription,
    winRate: s.winRate,
    targetPrice: s.targetPrice,
    stopLoss: s.stopLoss,
    riskRewardRatio: s.riskRewardRatio,
    strength: s.strength,
    indicators: s.indicators,
    generatedAt: s.generatedAt.toISOString(),
  };
}

// GET /api/signals
router.get("/signals", async (req, res) => {
  const parsed = ListSignalsQueryParams.safeParse(req.query);
  const params = parsed.success ? parsed.data : { type: "ALL" as const, minWinRate: 65, limit: 20 };

  const type = params.type ?? "ALL";
  const minWinRate = params.minWinRate ?? 65;
  const limit = Math.min(params.limit ?? 20, 100);

  const conditions = [eq(signalsTable.active, true), gte(signalsTable.winRate, minWinRate)];
  if (type !== "ALL") conditions.push(eq(signalsTable.signalType, type));

  refreshStaleStocks().catch(() => {});
  const signals = await db.select()
    .from(signalsTable)
    .where(and(...conditions))
    .orderBy(desc(signalsTable.winRate), desc(signalsTable.generatedAt))
    .limit(limit);

  const total = signals.length;
  const lastUpdated = signals.length > 0
    ? signals[0].generatedAt.toISOString()
    : new Date().toISOString();

  res.json({
    signals: signals.map(signalToResponse),
    total,
    lastUpdated,
  });
});

// GET /api/signals/stats
router.get("/signals/stats", async (req, res) => {
  const activeSignals = await db.select().from(signalsTable).where(eq(signalsTable.active, true));

  const bullishCount = activeSignals.filter(s => s.signalType === "BULLISH").length;
  const bearishCount = activeSignals.filter(s => s.signalType === "BEARISH").length;
  const avgWinRate = activeSignals.length > 0
    ? parseFloat((activeSignals.reduce((sum, s) => sum + s.winRate, 0) / activeSignals.length).toFixed(1))
    : 0;

  // Setup breakdown
  const setupMap = new Map<string, { count: number; totalWinRate: number }>();
  for (const sig of activeSignals) {
    const existing = setupMap.get(sig.setupName) ?? { count: 0, totalWinRate: 0 };
    setupMap.set(sig.setupName, { count: existing.count + 1, totalWinRate: existing.totalWinRate + sig.winRate });
  }
  const setupBreakdown = Array.from(setupMap.entries())
    .map(([setupName, { count, totalWinRate }]) => ({
      setupName,
      count,
      winRate: parseFloat((totalWinRate / count).toFixed(1)),
      avgReturn: parseFloat((totalWinRate / count / 10).toFixed(2)),
    }))
    .sort((a, b) => b.count - a.count);

  // Top sectors
  const sectorMap = new Map<string, number>();
  for (const sig of activeSignals) {
    sectorMap.set(sig.sector, (sectorMap.get(sig.sector) ?? 0) + 1);
  }
  const topSectors = Array.from(sectorMap.entries())
    .map(([sector, signalCount]) => ({ sector, signalCount }))
    .sort((a, b) => b.signalCount - a.signalCount)
    .slice(0, 5);

  res.json({
    totalSignalsToday: activeSignals.length,
    bullishCount,
    bearishCount,
    avgWinRate,
    setupBreakdown,
    topSectors,
  });
});

export default router;
