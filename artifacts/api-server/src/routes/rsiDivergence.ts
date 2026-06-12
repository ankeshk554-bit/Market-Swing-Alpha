import { Router } from "express";
import { fetchHistoricalBars } from "../lib/yahooFetcher.js";
import { STOCK_UNIVERSE } from "../lib/stockUniverse.js";
import { logger } from "../lib/logger.js";
import { refreshStaleStocks } from "../lib/dataRefresher.js";

const router = Router();

// ─── Types ────────────────────────────────────────────────────────────────────

export type DivType = "BULL_DIV" | "BEAR_DIV" | "BULL_HIDDEN" | "BEAR_HIDDEN";

export interface DivergenceResult {
  symbol:       string;
  name:         string;
  sector:       string;
  exchange:     string;
  currentPrice: number;
  changePct:    number;
  currentRSI:   number;
  divType:      DivType;
  // Price at the two pivots
  priceP1:      number;   // older pivot
  priceP2:      number;   // recent pivot
  // RSI at the two pivots
  rsiP1:        number;
  rsiP2:        number;
  // How many bars ago the recent pivot formed
  p2BarsAgo:    number;
  p1BarsAgo:    number;
  // RSI gap magnitude — higher = stronger divergence
  rsiDiff:      number;
  computedAt:   string;
}

export interface DivergenceResponse {
  divergences: DivergenceResult[];
  total:       number;
  cached:      boolean;
  computedAt:  string;
}

// ─── Cache ────────────────────────────────────────────────────────────────────

let cache: { data: DivergenceResponse; at: number } | null = null;
const CACHE_TTL = 15 * 60 * 1000;

// ─── RSI full series ──────────────────────────────────────────────────────────

function computeRSISeries(closes: number[], period = 14): (number | null)[] {
  if (closes.length < period + 1) return closes.map(() => null);
  const result: (number | null)[] = [];
  const gains: number[] = [];
  const losses: number[] = [];

  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gains.push(d > 0 ? d : 0);
    losses.push(d < 0 ? -d : 0);
  }

  // Seed with simple avg for first `period` moves
  let avgGain = gains.slice(0, period).reduce((a, b) => a + b, 0) / period;
  let avgLoss = losses.slice(0, period).reduce((a, b) => a + b, 0) / period;

  // First `period` bars: no RSI yet
  for (let i = 0; i <= period; i++) result.push(null);

  const rsiAt = (aG: number, aL: number) =>
    aL === 0 ? 100 : parseFloat((100 - 100 / (1 + aG / aL)).toFixed(2));

  result[period] = rsiAt(avgGain, avgLoss);

  for (let i = period; i < gains.length; i++) {
    avgGain = (avgGain * (period - 1) + gains[i]) / period;
    avgLoss = (avgLoss * (period - 1) + losses[i]) / period;
    result.push(rsiAt(avgGain, avgLoss));
  }

  return result;
}

// ─── Pivot detection ──────────────────────────────────────────────────────────

interface Pivot {
  idx:   number;  // bar index in original array
  price: number;
  rsi:   number;
}

function pivotLows(
  bars: Array<{ low: number }>,
  rsiSeries: (number | null)[],
  lookback = 3,
): Pivot[] {
  const result: Pivot[] = [];
  for (let i = lookback; i < bars.length - lookback; i++) {
    const lo = bars[i].low;
    let isPivot = true;
    for (let j = 1; j <= lookback; j++) {
      if (bars[i - j].low <= lo || bars[i + j].low <= lo) { isPivot = false; break; }
    }
    if (isPivot && rsiSeries[i] !== null) {
      result.push({ idx: i, price: lo, rsi: rsiSeries[i] as number });
    }
  }
  return result;
}

function pivotHighs(
  bars: Array<{ high: number }>,
  rsiSeries: (number | null)[],
  lookback = 3,
): Pivot[] {
  const result: Pivot[] = [];
  for (let i = lookback; i < bars.length - lookback; i++) {
    const hi = bars[i].high;
    let isPivot = true;
    for (let j = 1; j <= lookback; j++) {
      if (bars[i - j].high >= hi || bars[i + j].high >= hi) { isPivot = false; break; }
    }
    if (isPivot && rsiSeries[i] !== null) {
      result.push({ idx: i, price: hi, rsi: rsiSeries[i] as number });
    }
  }
  return result;
}

// ─── Divergence check ─────────────────────────────────────────────────────────

const MIN_PIVOT_GAP  = 5;   // bars between P1 and P2
const MAX_P2_BARS_AGO = 20;  // P2 must be within last 20 bars
const MIN_RSI_DIFF   = 2.0;  // minimum RSI gap to count as real divergence

function detectDivergences(
  bars: Array<{ date: string; open: number; high: number; low: number; close: number; volume: number }>,
  symbol: string,
  name: string,
  sector: string,
  exchange: string,
): DivergenceResult[] {
  if (bars.length < 40) return [];

  const closes   = bars.map(b => b.close);
  const rsiSeries = computeRSISeries(closes);
  const n = bars.length;

  const currentPrice = closes[n - 1];
  const prevClose    = closes[n - 2] ?? currentPrice;
  const changePct    = parseFloat(((currentPrice - prevClose) / prevClose * 100).toFixed(2));
  const currentRSI   = (rsiSeries[n - 1] ?? rsiSeries[n - 2] ?? 50) as number;
  const computedAt   = new Date().toISOString();

  const results: DivergenceResult[] = [];

  // ── Bullish regular: price LL, RSI HL ────────────────────────────────────
  // ── Bullish hidden:  price HL, RSI LL ────────────────────────────────────
  const lows = pivotLows(bars, rsiSeries);
  if (lows.length >= 2) {
    // Take the last two pivot lows where P2 is recent enough
    const recentLows = lows.filter(p => n - 1 - p.idx <= MAX_P2_BARS_AGO + 3);
    for (let i = recentLows.length - 1; i >= 1; i--) {
      const p2 = recentLows[i];      // more recent
      const p1 = recentLows[i - 1]; // older
      if (p2.idx - p1.idx < MIN_PIVOT_GAP) continue;
      if (n - 1 - p2.idx > MAX_P2_BARS_AGO) break;

      const priceDiff = p2.price - p1.price;
      const rsiDiff   = Math.abs(p2.rsi - p1.rsi);
      if (rsiDiff < MIN_RSI_DIFF) continue;

      // Bullish regular: price LL, RSI HL
      if (priceDiff < 0 && p2.rsi > p1.rsi) {
        results.push({
          symbol, name, sector, exchange, currentPrice, changePct, currentRSI,
          divType:   "BULL_DIV",
          priceP1:   parseFloat(p1.price.toFixed(2)),
          priceP2:   parseFloat(p2.price.toFixed(2)),
          rsiP1:     p1.rsi,
          rsiP2:     p2.rsi,
          p1BarsAgo: n - 1 - p1.idx,
          p2BarsAgo: n - 1 - p2.idx,
          rsiDiff:   parseFloat(rsiDiff.toFixed(1)),
          computedAt,
        });
        break; // one per stock
      }

      // Bullish hidden: price HL, RSI LL
      if (priceDiff > 0 && p2.rsi < p1.rsi) {
        results.push({
          symbol, name, sector, exchange, currentPrice, changePct, currentRSI,
          divType:   "BULL_HIDDEN",
          priceP1:   parseFloat(p1.price.toFixed(2)),
          priceP2:   parseFloat(p2.price.toFixed(2)),
          rsiP1:     p1.rsi,
          rsiP2:     p2.rsi,
          p1BarsAgo: n - 1 - p1.idx,
          p2BarsAgo: n - 1 - p2.idx,
          rsiDiff:   parseFloat(rsiDiff.toFixed(1)),
          computedAt,
        });
        break;
      }
    }
  }

  // ── Bearish regular: price HH, RSI LH ───────────────────────────────────
  // ── Bearish hidden:  price LH, RSI HH ───────────────────────────────────
  const highs = pivotHighs(bars, rsiSeries);
  if (highs.length >= 2) {
    const recentHighs = highs.filter(p => n - 1 - p.idx <= MAX_P2_BARS_AGO + 3);
    for (let i = recentHighs.length - 1; i >= 1; i--) {
      const p2 = recentHighs[i];
      const p1 = recentHighs[i - 1];
      if (p2.idx - p1.idx < MIN_PIVOT_GAP) continue;
      if (n - 1 - p2.idx > MAX_P2_BARS_AGO) break;

      const priceDiff = p2.price - p1.price;
      const rsiDiff   = Math.abs(p2.rsi - p1.rsi);
      if (rsiDiff < MIN_RSI_DIFF) continue;

      // Bearish regular: price HH, RSI LH
      if (priceDiff > 0 && p2.rsi < p1.rsi) {
        results.push({
          symbol, name, sector, exchange, currentPrice, changePct, currentRSI,
          divType:   "BEAR_DIV",
          priceP1:   parseFloat(p1.price.toFixed(2)),
          priceP2:   parseFloat(p2.price.toFixed(2)),
          rsiP1:     p1.rsi,
          rsiP2:     p2.rsi,
          p1BarsAgo: n - 1 - p1.idx,
          p2BarsAgo: n - 1 - p2.idx,
          rsiDiff:   parseFloat(rsiDiff.toFixed(1)),
          computedAt,
        });
        break;
      }

      // Bearish hidden: price LH, RSI HH
      if (priceDiff < 0 && p2.rsi > p1.rsi) {
        results.push({
          symbol, name, sector, exchange, currentPrice, changePct, currentRSI,
          divType:   "BEAR_HIDDEN",
          priceP1:   parseFloat(p1.price.toFixed(2)),
          priceP2:   parseFloat(p2.price.toFixed(2)),
          rsiP1:     p1.rsi,
          rsiP2:     p2.rsi,
          p1BarsAgo: n - 1 - p1.idx,
          p2BarsAgo: n - 1 - p2.idx,
          rsiDiff:   parseFloat(rsiDiff.toFixed(1)),
          computedAt,
        });
        break;
      }
    }
  }

  return results;
}

// ─── Pool helper ──────────────────────────────────────────────────────────────

async function poolMap<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return results;
}

// ─── Route ────────────────────────────────────────────────────────────────────

router.get("/signals/rsi-divergence", async (req, res) => {
  refreshStaleStocks().catch(() => {});
  const refresh  = req.query.refresh === "true";
  const typeFilter = (req.query.type as string | undefined) ?? "ALL";

  if (!refresh && cache && Date.now() - cache.at < CACHE_TTL) {
    const filtered = typeFilter === "ALL"
      ? cache.data.divergences
      : cache.data.divergences.filter(d => d.divType === typeFilter);
    return res.json({ ...cache.data, divergences: filtered, cached: true });
  }

  try {
    const allResults: DivergenceResult[] = [];

    await poolMap(STOCK_UNIVERSE, 5, async (stock) => {
      try {
        const bars = await fetchHistoricalBars(stock.yahooSymbol, "6mo");
        if (bars.length < 40) return;
        const divs = detectDivergences(bars, stock.symbol, stock.name, stock.sector, stock.exchange);
        allResults.push(...divs);
      } catch (err) {
        logger.warn({ symbol: stock.symbol, err }, "RSI divergence scan failed");
      }
    });

    // Rank: regular divs first, then hidden; within each sort by rsiDiff desc
    const rankOrder: Record<DivType, number> = {
      BULL_DIV:    0,
      BEAR_DIV:    1,
      BULL_HIDDEN: 2,
      BEAR_HIDDEN: 3,
    };
    allResults.sort((a, b) => {
      const ro = rankOrder[a.divType] - rankOrder[b.divType];
      if (ro !== 0) return ro;
      return b.rsiDiff - a.rsiDiff;
    });

    const response: DivergenceResponse = {
      divergences: allResults,
      total:       allResults.length,
      cached:      false,
      computedAt:  new Date().toISOString(),
    };

    cache = { data: response, at: Date.now() };

    const filtered = typeFilter === "ALL"
      ? allResults
      : allResults.filter(d => d.divType === typeFilter);

    return res.json({ ...response, divergences: filtered, cached: false });
  } catch (err) {
    logger.error({ err }, "RSI divergence route error");
    return res.status(500).json({ error: "Failed to compute RSI divergences" });
  }
});

export default router;
