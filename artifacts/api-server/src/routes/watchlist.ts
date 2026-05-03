import { Router } from "express";
import { db, watchlistTable, stocksTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { AddToWatchlistBody, RemoveFromWatchlistParams } from "@workspace/api-zod";
import { getOrFetchStock } from "../lib/dataRefresher.js";
import { STOCK_UNIVERSE } from "../lib/stockUniverse.js";
import { checkWatchlistPullbacks, getAlertHistory } from "../lib/watchlistAlertEngine.js";
import { runVWAPScan } from "./screener.js";

const router = Router();

// GET /api/watchlist
router.get("/watchlist", async (req, res) => {
  const items = await db.select().from(watchlistTable);
  const enriched = await Promise.all(
    items.map(async item => {
      const stock = await getOrFetchStock(item.symbol);
      return {
        id: item.id,
        symbol: item.symbol,
        name: item.name,
        exchange: item.exchange,
        addedAt: item.addedAt.toISOString(),
        addedPrice: item.addedPrice,
        currentPrice: stock?.currentPrice ?? item.addedPrice,
        change: stock?.change ?? 0,
        changePct: stock?.changePct ?? 0,
        indicators: {
          rsi14: stock?.rsi14 ?? null,
          macdLine: stock?.macdLine ?? null,
          macdSignal: stock?.macdSignal ?? null,
          macdHistogram: stock?.macdHistogram ?? null,
          ema20: stock?.ema20 ?? null,
          ema50: stock?.ema50 ?? null,
          ema200: stock?.ema200 ?? null,
          bbUpper: stock?.bbUpper ?? null,
          bbMiddle: stock?.bbMiddle ?? null,
          bbLower: stock?.bbLower ?? null,
          adx14: stock?.adx14 ?? null,
          atr14: stock?.atr14 ?? null,
          volumeRatio: stock?.volumeRatio ?? null,
          stochK: stock?.stochK ?? null,
          stochD: stock?.stochD ?? null,
        },
        signalType: stock?.signalType ?? null,
      };
    })
  );

  res.json({ items: enriched, total: enriched.length });
});

// POST /api/watchlist
router.post("/watchlist", async (req, res) => {
  const body = AddToWatchlistBody.parse(req.body);
  const stockInfo = STOCK_UNIVERSE.find(s =>
    s.symbol === body.symbol || s.symbol.toLowerCase() === body.symbol.toLowerCase()
  );
  if (!stockInfo) {
    res.status(400).json({ error: `Symbol ${body.symbol} not found in stock universe` });
    return;
  }

  const stock = await getOrFetchStock(stockInfo.symbol);
  const addedPrice = stock?.currentPrice ?? 0;

  const [item] = await db.insert(watchlistTable).values({
    symbol: stockInfo.symbol,
    name: stockInfo.name,
    exchange: stockInfo.exchange,
    addedPrice,
  }).returning();

  res.status(201).json({
    id: item.id,
    symbol: item.symbol,
    name: item.name,
    exchange: item.exchange,
    addedAt: item.addedAt.toISOString(),
    addedPrice: item.addedPrice,
    currentPrice: stock?.currentPrice ?? addedPrice,
    change: stock?.change ?? 0,
    changePct: stock?.changePct ?? 0,
    indicators: {
      rsi14: stock?.rsi14 ?? null,
      macdLine: stock?.macdLine ?? null,
      macdSignal: stock?.macdSignal ?? null,
      macdHistogram: stock?.macdHistogram ?? null,
      ema20: stock?.ema20 ?? null,
      ema50: stock?.ema50 ?? null,
      ema200: stock?.ema200 ?? null,
      bbUpper: stock?.bbUpper ?? null,
      bbMiddle: stock?.bbMiddle ?? null,
      bbLower: stock?.bbLower ?? null,
      adx14: stock?.adx14 ?? null,
      atr14: stock?.atr14 ?? null,
      volumeRatio: stock?.volumeRatio ?? null,
      stochK: stock?.stochK ?? null,
      stochD: stock?.stochD ?? null,
    },
    signalType: stock?.signalType ?? null,
  });
});

// DELETE /api/watchlist/:id
router.delete("/watchlist/:id", async (req, res) => {
  const { id } = RemoveFromWatchlistParams.parse({ id: req.params.id });
  await db.delete(watchlistTable).where(eq(watchlistTable.id, id));
  res.status(204).send();
});

// GET /api/watchlist/alerts/history — return in-memory alert history
router.get("/watchlist/alerts/history", (_req, res) => {
  res.json({ alerts: getAlertHistory() });
});

// GET /api/watchlist/alerts/check — manually trigger a watchlist pullback check
router.get("/watchlist/alerts/check", async (_req, res) => {
  try {
    const scan      = await runVWAPScan();
    const triggered = await checkWatchlistPullbacks(scan);
    res.json({
      triggered:    triggered.length,
      alerts:       triggered,
      scannedCount: scan.length,
      timestamp:    new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ error: "Check failed" });
  }
});

export default router;
