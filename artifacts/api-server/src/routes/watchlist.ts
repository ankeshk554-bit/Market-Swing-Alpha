import { Router } from "express";
import { db, watchlistTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { AddToWatchlistBody, RemoveFromWatchlistParams } from "@workspace/api-zod";
import { getOrFetchStock, refreshStaleStocks } from "../lib/dataRefresher.js";
import { STOCK_UNIVERSE } from "../lib/stockUniverse.js";
import { checkWatchlistPullbacks, getAlertHistory } from "../lib/watchlistAlertEngine.js";
import { runVWAPScan } from "./screener.js";
import { fetchHistoricalBars, fetchFundamentals } from "../lib/yahooFetcher.js";

const router = Router();

router.get("/watchlist", async (_req, res) => {
  refreshStaleStocks().catch(() => {});
  const items = await db.select().from(watchlistTable);
  const enriched = await Promise.all(
    items.map(async item => {
      const stock = await getOrFetchStock(item.symbol);
      const stockInfo = STOCK_UNIVERSE.find(s => s.symbol === item.symbol);
      return {
        id: item.id,
        symbol: item.symbol,
        name: item.name,
        exchange: item.exchange,
        sector: stockInfo?.sector ?? "Other",
        addedAt: item.addedAt.toISOString(),
        addedPrice: item.addedPrice,
        currentPrice: stock?.currentPrice ?? item.addedPrice,
        change: stock?.change ?? 0,
        changePct: stock?.changePct ?? 0,
        targetMeanPrice: (stock as any)?.targetMeanPrice ?? null,
        marketCap: stock?.marketCap ?? null,
        pe: (stock as any)?.pe ?? null,
        dividendYield: (stock as any)?.dividendYield ?? null,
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

router.get("/watchlist/sparklines", async (_req, res) => {
  refreshStaleStocks().catch(() => {});
  const items = await db.select().from(watchlistTable);
  const results: Record<string, { date: string; close: number }[]> = {};

  await Promise.all(items.map(async item => {
    try {
      const stockInfo = STOCK_UNIVERSE.find(s => s.symbol === item.symbol);
      if (!stockInfo) return;
      const bars = await fetchHistoricalBars(stockInfo.yahooSymbol, "3mo");
      results[item.symbol] = bars.map(b => ({
        date: typeof b.date === "string" ? b.date : (b.date as Date).toISOString(),
        close: b.close,
      }));
    } catch {
      results[item.symbol] = [];
    }
  }));

  res.json(results);
});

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
    targetMeanPrice: (stock as any)?.targetMeanPrice ?? null,
    marketCap: stock?.marketCap ?? null,
    pe: (stock as any)?.pe ?? null,
    dividendYield: (stock as any)?.dividendYield ?? null,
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

router.post("/watchlist/import", async (req, res) => {
  const { csv } = req.body as { csv: string };
  if (!csv) {
    res.status(400).json({ error: "No CSV data provided" });
    return;
  }

  const lines = csv.split("\n").map((l: string) => l.trim()).filter(Boolean);
  if (lines.length < 2) {
    res.status(400).json({ error: "CSV appears empty" });
    return;
  }

  const header = lines[0].split(",").map((h: string) => h.trim().replace(/^"|"$/g, "").toLowerCase());
  const symbolColIdx = header.findIndex((h: string) => ["symbol", "tradingsymbol", "isin", "scrip", "stock", "instrument", "name"].includes(h));

  const imported: string[] = [];
  const skipped: string[] = [];
  const notFound: string[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(",").map((c: string) => c.trim().replace(/^"|"$/g, ""));
    const rawSymbol = symbolColIdx >= 0 ? cols[symbolColIdx] : cols[0];
    if (!rawSymbol) continue;
    const symbol = rawSymbol.replace(/\.(NS|BO|NSE|BSE)$/i, "").toUpperCase();

    const stockInfo = STOCK_UNIVERSE.find(s =>
      s.symbol === symbol ||
      s.symbol.toLowerCase() === symbol.toLowerCase() ||
      s.yahooSymbol.replace(".NS", "").replace(".BO", "").toUpperCase() === symbol
    );

    if (!stockInfo) {
      notFound.push(symbol);
      continue;
    }

    const existing = await db.select().from(watchlistTable).where(eq(watchlistTable.symbol, stockInfo.symbol));
    if (existing.length > 0) {
      skipped.push(stockInfo.symbol);
      continue;
    }

    const stock = await getOrFetchStock(stockInfo.symbol);
    await db.insert(watchlistTable).values({
      symbol: stockInfo.symbol,
      name: stockInfo.name,
      exchange: stockInfo.exchange,
      addedPrice: stock?.currentPrice ?? 0,
    });

    imported.push(stockInfo.symbol);
  }

  res.json({
    imported: imported.length,
    skipped: skipped.length,
    notFound: notFound.length,
    importedSymbols: imported,
    skippedSymbols: skipped,
    notFoundSymbols: notFound,
  });
});

router.delete("/watchlist/:id", async (req, res) => {
  const { id } = RemoveFromWatchlistParams.parse({ id: req.params.id });
  await db.delete(watchlistTable).where(eq(watchlistTable.id, id));
  res.status(204).send();
});

router.get("/watchlist/alerts/history", (_req, res) => {
  res.json({ alerts: getAlertHistory() });
});

router.get("/watchlist/alerts/check", async (_req, res) => {
  refreshStaleStocks().catch(() => {});
  try {
    const scan = await runVWAPScan();
    const triggered = await checkWatchlistPullbacks(scan);
    res.json({
      triggered: triggered.length,
      alerts: triggered,
      scannedCount: scan.length,
      timestamp: new Date().toISOString(),
    });
  } catch {
    res.status(500).json({ error: "Check failed" });
  }
});

router.get("/watchlist/fair-value/:symbol", async (req, res) => {
  refreshStaleStocks().catch(() => {});
  const symbol = (req.params.symbol ?? "").toUpperCase().trim();
  if (!symbol) {
    res.status(400).json({ error: "Symbol required" });
    return;
  }
  const universeEntry = STOCK_UNIVERSE.find(s => s.symbol === symbol);
  const yahooSym = universeEntry?.yahooSymbol ?? `${symbol}.NS`;
  const fund = await fetchFundamentals(yahooSym);
  if (!fund?.currentPrice) {
    res.status(422).json({ error: `Fundamental data unavailable for ${symbol}` });
    return;
  }
  const fairValue = fund.targetMeanPrice ?? null;
  res.json({
    symbol,
    fairValue,
    currentPrice: fund.currentPrice,
    upsidePct: fairValue ? parseFloat((((fairValue - fund.currentPrice) / fund.currentPrice) * 100).toFixed(1)) : null,
    pe: fund.trailingPE ?? null,
    dividendYield: null,
    marketCap: null,
  });
});

export default router;
