import { db, stocksTable, signalsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { STOCK_UNIVERSE } from "./stockUniverse.js";
import { fetchQuote, fetchHistoricalBars } from "./yahooFetcher.js";
import { computeAllIndicators } from "./indicators.js";
import { detectSignals } from "./signalDetector.js";
import { logger } from "./logger.js";

// Cache TTL in ms: 30 minutes for cached data
const CACHE_TTL_MS = 30 * 60 * 1000;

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
    const currentPrice = quote?.regularMarketPrice ?? bars[bars.length - 1].close;
    const prevClose = bars[bars.length - 2]?.close ?? currentPrice;
    const change = quote?.regularMarketChange ?? (currentPrice - prevClose);
    const changePct = quote?.regularMarketChangePercent ?? ((change / prevClose) * 100);

    await db.insert(stocksTable).values({
      symbol: stockInfo.symbol,
      name: stockInfo.name,
      exchange: stockInfo.exchange,
      sector: stockInfo.sector,
      currentPrice,
      change: parseFloat(change.toFixed(2)),
      changePct: parseFloat(changePct.toFixed(2)),
      volume: quote?.regularMarketVolume ?? bars[bars.length - 1].volume,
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
        volume: quote?.regularMarketVolume ?? bars[bars.length - 1].volume,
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
        indicators: indicators as Record<string, number | null>,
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

function isStale(updatedAt: Date): boolean {
  return Date.now() - updatedAt.getTime() > CACHE_TTL_MS;
}

export function isCacheStale(updatedAt: Date): boolean {
  return isStale(updatedAt);
}
