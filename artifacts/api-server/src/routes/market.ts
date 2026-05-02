import { Router } from "express";
import { db, stocksTable } from "@workspace/db";
import { desc, asc, eq } from "drizzle-orm";
import { fetchQuote } from "../lib/yahooFetcher.js";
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

export default router;
