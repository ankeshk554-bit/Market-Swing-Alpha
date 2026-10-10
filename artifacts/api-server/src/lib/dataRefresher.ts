import { db, stocksTable, signalsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { STOCK_UNIVERSE } from "./stockUniverse.js";
import { fetchQuote, fetchHistoricalBars } from "./yahooFetcher.js";
import { computeAllIndicators } from "./indicators.js";
import { detectSignals } from "./signalDetector.js";
import { logger } from "./logger.js";
import { getCachedFyersQuote, getFyersQuote, getFyersStatus } from "./fyers.js";

// Cache TTL in ms: 30 minutes for deep cached data (indicators + signals)
const CACHE_TTL_MS = 30 * 60 * 1000;
// Live price staleness: 90 seconds — quotes older than this are considered stale
const LIVE_PRICE_STALE_MS = 90 * 1000;
// On-demand stale threshold: 2 minutes — if data is older than this, refresh on API request
const ONDEMAND_STALE_MS = 2 * 60 * 1000;

export async function refreshStockData(symbol: string): Promise<void> {
  const stockInfo = STOCK_UNIVERSE.find(s => s.symbol === symbol);
  if (!stockInfo) return;

  try {
    const bars = await fetchHistoricalBars(stockInfo.yahooSymbol, "6mo");
    if (bars.length < 30) {
      logger.warn({ symbol }, "Not enough historical bars");
      return;
    }
    const quote = await fetchQuote(stockInfo.yahooSymbol);
    const indicators = computeAllIndicators(bars);
    const detectedSignals = detectSignals(bars, indicators);
    const primarySignal = detectedSignals[0] ?? null;

    // Upsert stock
    const fyersConfigured = getFyersStatus().configured;
    const liveQuote = getCachedFyersQuote(symbol);
    const existingRows = fyersConfigured && !liveQuote
      ? await db
          .select({
            currentPrice: stocksTable.currentPrice,
            change: stocksTable.change,
            changePct: stocksTable.changePct,
            volume: stocksTable.volume,
          })
          .from(stocksTable)
          .where(eq(stocksTable.symbol, symbol))
          .limit(1)
      : [];
    const existing = existingRows[0];
    const currentPrice = liveQuote?.lp ??
      (fyersConfigured
        ? existing?.currentPrice ?? bars[bars.length - 1].close
        : quote?.regularMarketPrice ?? bars[bars.length - 1].close);
    const prevClose = liveQuote?.pc ??
      (fyersConfigured
        ? (existing?.change === null || existing?.change === undefined ? currentPrice : currentPrice - existing.change)
        : bars[bars.length - 2]?.close ?? currentPrice);
    const change = liveQuote?.ch ??
      (fyersConfigured ? existing?.change ?? 0 : quote?.regularMarketChange ?? (currentPrice - prevClose));
    const changePct = liveQuote?.chp ??
      (fyersConfigured ? existing?.changePct ?? 0 : quote?.regularMarketChangePercent ?? ((change / prevClose) * 100));
    const volume = liveQuote?.v ??
      (fyersConfigured ? existing?.volume ?? 0 : quote?.regularMarketVolume ?? bars[bars.length - 1].volume);

    await db.insert(stocksTable).values({
      symbol: stockInfo.symbol,
      name: stockInfo.name,
      exchange: stockInfo.exchange,
      sector: stockInfo.sector,
      currentPrice,
      change: parseFloat(change.toFixed(2)),
      changePct: parseFloat(changePct.toFixed(2)),
      volume,
      marketCap: quote?.marketCap ?? null,
      high52w: quote?.fiftyTwoWeekHigh ?? null,
      low52w: quote?.fiftyTwoWeekLow ?? null,
      rsi14: indicators.rsi14,
      macdLine: indicators.macdLine,
      macdSignal: indicators.macdSignal,
      macdHistogram: indicators.macdHistogram,
      ema20: indicators.ema20,
      ema50: indicators.ema50,
      ema200: indicators.ema200,
      bbUpper: indicators.bbUpper,
      bbMiddle: indicators.bbMiddle,
      bbLower: indicators.bbLower,
      adx14: indicators.adx14,
      atr14: indicators.atr14,
      volumeRatio: indicators.volumeRatio,
      stochK: indicators.stochK,
      stochD: indicators.stochD,
      signalType: primarySignal?.signalType ?? null,
      setupName: primarySignal?.setupName ?? null,
      winRate: primarySignal?.winRate ?? null,
    }).onConflictDoUpdate({
      target: stocksTable.symbol,
      set: {
        currentPrice,
        change: parseFloat(change.toFixed(2)),
        changePct: parseFloat(changePct.toFixed(2)),
        volume,
        marketCap: quote?.marketCap ?? null,
        high52w: quote?.fiftyTwoWeekHigh ?? null,
        low52w: quote?.fiftyTwoWeekLow ?? null,
        rsi14: indicators.rsi14,
        macdLine: indicators.macdLine,
        macdSignal: indicators.macdSignal,
        macdHistogram: indicators.macdHistogram,
        ema20: indicators.ema20,
        ema50: indicators.ema50,
        ema200: indicators.ema200,
        bbUpper: indicators.bbUpper,
        bbMiddle: indicators.bbMiddle,
        bbLower: indicators.bbLower,
        adx14: indicators.adx14,
        atr14: indicators.atr14,
        volumeRatio: indicators.volumeRatio,
        stochK: indicators.stochK,
        stochD: indicators.stochD,
        signalType: primarySignal?.signalType ?? null,
        setupName: primarySignal?.setupName ?? null,
        winRate: primarySignal?.winRate ?? null,
        updatedAt: new Date(),
      }
    });

    // Deactivate old signals and insert new ones
    await db.update(signalsTable).set({ active: false }).where(eq(signalsTable.symbol, symbol));
    for (const sig of detectedSignals) {
      await db.insert(signalsTable).values({
        symbol: stockInfo.symbol,
        name: stockInfo.name,
        exchange: stockInfo.exchange,
        sector: stockInfo.sector,
        currentPrice,
        signalType: sig.signalType,
        setupName: sig.setupName,
        setupDescription: sig.setupDescription,
        winRate: sig.winRate,
        targetPrice: sig.targetPrice,
        stopLoss: sig.stopLoss,
        riskRewardRatio: sig.riskRewardRatio,
        strength: sig.strength,
        indicators: indicators as unknown as Record<string, number | null>,
        active: true,
      });
    }
  } catch (err) {
    logger.error({ symbol, err }, "Error refreshing stock data");
  }
}

export async function ensureStockInDb(symbol: string): Promise<void> {
  const rows = await db.select().from(stocksTable).where(eq(stocksTable.symbol, symbol)).limit(1);
  if (rows.length === 0 || isStale(rows[0].updatedAt)) {
    await refreshStockData(symbol);
  }
}

export async function getOrFetchStock(symbol: string) {
  const rows = await db.select().from(stocksTable).where(eq(stocksTable.symbol, symbol)).limit(1);
  if (rows.length > 0 && !isStale(rows[0].updatedAt)) {
    return rows[0];
  }
  await refreshStockData(symbol);
  const fresh = await db.select().from(stocksTable).where(eq(stocksTable.symbol, symbol)).limit(1);
  return fresh[0] ?? null;
}

/**
 * Lightweight refresh: only fetches the live quote and updates price/change/volume.
 * Does NOT recompute indicators or signals (that is expensive). Use this for
 * real-time price updates during market hours.
 */
export async function refreshStockQuotes(symbol: string): Promise<void> {
  const stockInfo = STOCK_UNIVERSE.find(s => s.symbol === symbol);
  if (!stockInfo) return;

  try {
    // Once FYERS is authorized, live prices stay on the FYERS feed. Do not replace
    // an absent or delayed FYERS tick with a different broker's quote.
    if (getFyersStatus().configured) return;

    if (getFyersQuote(symbol)) return;

    const quote = await fetchQuote(stockInfo.yahooSymbol);
    if (!quote || !quote.regularMarketPrice) return;

    // Derive change from quote if available, otherwise compute from prev close
    const change = quote.regularMarketChange ?? 0;
    const changePct = quote.regularMarketChangePercent ?? 0;

    await db
      .update(stocksTable)
      .set({
        currentPrice: quote.regularMarketPrice,
        change: parseFloat(change.toFixed(2)),
        changePct: parseFloat(changePct.toFixed(2)),
        volume: quote.regularMarketVolume ?? 0,
        marketCap: quote.marketCap ?? null,
        high52w: quote.fiftyTwoWeekHigh ?? null,
        low52w: quote.fiftyTwoWeekLow ?? null,
        updatedAt: new Date(),
      })
      .where(eq(stocksTable.symbol, symbol));

    logger.debug({ symbol, price: quote.regularMarketPrice, changePct }, "Quote refresh");
  } catch (err) {
    logger.warn({ symbol, err }, "Quote refresh failed");
  }
}

/** Check if the stock's last quote-only update is stale (live price). */
export function isQuoteStale(updatedAt: Date): boolean {
  return Date.now() - updatedAt.getTime() > LIVE_PRICE_STALE_MS;
}

/** Check if data is stale for on-demand refresh (2 min threshold). */
export function isOnDemandStale(updatedAt: Date): boolean {
  return Date.now() - updatedAt.getTime() > ONDEMAND_STALE_MS;
}

/**
 * Refresh all stocks that are stale (on-demand threshold) in the background.
 * Called from API endpoints so every frontend poll triggers fresh data.
 */
export async function refreshStaleStocks(): Promise<void> {
  try {
    const rows = await db
      .select({ symbol: stocksTable.symbol, updatedAt: stocksTable.updatedAt })
      .from(stocksTable);

    const stale = rows.filter((r) => isOnDemandStale(r.updatedAt));
    if (stale.length === 0) return;

    // Refresh stale stocks in parallel batches (max 8 at a time)
    const batchSize = 8;
    for (let i = 0; i < stale.length; i += batchSize) {
      const batch = stale.slice(i, i + batchSize);
      await Promise.all(batch.map((s) => refreshStockQuotes(s.symbol)));
      // Small delay between batches to avoid hammering Yahoo
      if (i + batchSize < stale.length) {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    logger.info({ staleCount: stale.length }, "Stale stocks refreshed on-demand");
  } catch (err) {
    logger.warn({ err }, "On-demand refresh failed");
  }
}

function isStale(updatedAt: Date): boolean {
  return Date.now() - updatedAt.getTime() > CACHE_TTL_MS;
}

export function isCacheStale(updatedAt: Date): boolean {
  return isStale(updatedAt);
}
