import { Router } from "express";
import { fetchHistoricalBars } from "../lib/yahooFetcher.js";
import { STOCK_UNIVERSE } from "../lib/stockUniverse.js";
import { refreshStaleStocks } from "../lib/dataRefresher.js";

const router = Router();

// ─── S/R pivot detection (mirrors frontend algorithm) ────────────────────────
interface SRLevel { price: number; type: "support" | "resistance"; strength: number }

function detectSRLevels(
  bars: Array<{ high: number; low: number; close: number }>,
  lookback = 3,
  clusterPct = 0.008,
  maxLevels = 8,
): SRLevel[] {
  const pivotHighs: number[] = [];
  const pivotLows:  number[] = [];

  for (let i = lookback; i < bars.length - lookback; i++) {
    const hi = bars[i].high; const lo = bars[i].low;
    let isHigh = true, isLow = true;
    for (let j = 1; j <= lookback; j++) {
      if (bars[i - j].high >= hi || bars[i + j].high >= hi) isHigh = false;
      if (bars[i - j].low  <= lo || bars[i + j].low  <= lo) isLow  = false;
    }
    if (isHigh) pivotHighs.push(hi);
    if (isLow)  pivotLows.push(lo);
  }

  function cluster(prices: number[]): Array<{ price: number; count: number }> {
    const sorted = [...prices].sort((a, b) => a - b);
    const groups: Array<{ sum: number; count: number }> = [];
    for (const p of sorted) {
      const g = groups.find(g => Math.abs(g.sum / g.count - p) / p < clusterPct);
      if (g) { g.sum += p; g.count++; }
      else groups.push({ sum: p, count: 1 });
    }
    return groups.map(g => ({ price: parseFloat((g.sum / g.count).toFixed(2)), count: g.count }));
  }

  const resistances = cluster(pivotHighs).map(c => ({ price: c.price, type: "resistance" as const, strength: c.count }));
  const supports    = cluster(pivotLows).map(c  => ({ price: c.price, type: "support"    as const, strength: c.count }));

  return [...resistances, ...supports]
    .sort((a, b) => b.strength - a.strength)
    .slice(0, maxLevels);
}

// ─── Breakout detection ───────────────────────────────────────────────────────
type BreakoutType = "BULLISH_BREAKOUT" | "BEARISH_BREAKDOWN" | "NEAR_BREAKOUT";

interface BreakoutResult {
  symbol:        string;
  name:          string;
  sector:        string;
  exchange:      string;
  currentPrice:  number;
  breakoutType:  BreakoutType;
  level:         number;
  levelStrength: number;
  distancePct:   number;   // % from breakout level (positive = above R, negative = below S)
  volRatio:      number;   // last volume / avg20 volume
  lastVolume:    number;
  changePct:     number;
  computedAt:    string;
}

function detectBreakout(
  bars: Array<{ date: string; open: number; high: number; low: number; close: number; volume: number }>,
  info: { symbol: string; name: string; sector: string; exchange: string },
): BreakoutResult | null {
  if (bars.length < 30) return null;

  // Use all but last 4 bars for S/R (so we detect fresh crossings)
  const srBars = bars.slice(0, -4);
  const levels = detectSRLevels(srBars);
  if (levels.length === 0) return null;

  const last    = bars[bars.length - 1];
  const prev5   = bars.slice(-6, -1);
  const avgVol  = bars.slice(-22, -2).reduce((s, b) => s + b.volume, 0) / 20;
  const volRatio = avgVol > 0 ? parseFloat((last.volume / avgVol).toFixed(2)) : 1;
  const changePct = bars.length >= 2
    ? parseFloat((((last.close - bars[bars.length - 2].close) / bars[bars.length - 2].close) * 100).toFixed(2))
    : 0;

  // Check confirmed breakouts first (require vol > 1.2× avg)
  for (const lvl of levels) {
    if (lvl.type === "resistance") {
      const wasBelowBefore = prev5.slice(0, 3).some(b => b.close < lvl.price * 1.005);
      if (last.close > lvl.price && wasBelowBefore && volRatio >= 1.2) {
        return {
          ...info, currentPrice: last.close, breakoutType: "BULLISH_BREAKOUT",
          level: lvl.price, levelStrength: lvl.strength,
          distancePct: parseFloat(((last.close - lvl.price) / lvl.price * 100).toFixed(2)),
          volRatio, lastVolume: last.volume, changePct, computedAt: new Date().toISOString(),
        };
      }
    } else {
      const wasAboveBefore = prev5.slice(0, 3).some(b => b.close > lvl.price * 0.995);
      if (last.close < lvl.price && wasAboveBefore && volRatio >= 1.2) {
        return {
          ...info, currentPrice: last.close, breakoutType: "BEARISH_BREAKDOWN",
          level: lvl.price, levelStrength: lvl.strength,
          distancePct: parseFloat(((last.close - lvl.price) / lvl.price * 100).toFixed(2)),
          volRatio, lastVolume: last.volume, changePct, computedAt: new Date().toISOString(),
        };
      }
    }
  }

  // Check "near breakout" — within 1.5% of resistance on rising volume
  for (const lvl of levels.filter(l => l.type === "resistance").slice(0, 4)) {
    const distPct = (lvl.price - last.close) / lvl.price * 100;
    if (distPct >= 0 && distPct < 1.5 && volRatio >= 1.1) {
      return {
        ...info, currentPrice: last.close, breakoutType: "NEAR_BREAKOUT",
        level: lvl.price, levelStrength: lvl.strength,
        distancePct: parseFloat((-distPct).toFixed(2)),
        volRatio, lastVolume: last.volume, changePct, computedAt: new Date().toISOString(),
      };
    }
  }

  return null;
}

// ─── Concurrency limiter ──────────────────────────────────────────────────────
async function pool<T>(tasks: (() => Promise<T>)[], concurrency: number): Promise<T[]> {
  const results: T[] = [];
  let i = 0;
  const workers = Array.from({ length: concurrency }, async () => {
    while (i < tasks.length) {
      const idx = i++;
      results[idx] = await tasks[idx]();
    }
  });
  await Promise.all(workers);
  return results;
}

// ─── Cache ────────────────────────────────────────────────────────────────────
let cache: { data: BreakoutResult[]; expiresAt: number } | null = null;
const TTL = 15 * 60 * 1000;

// GET /api/signals/breakouts?type=ALL&minVolRatio=1.2&minStrength=1
router.get("/signals/breakouts", async (req, res) => {
  refreshStaleStocks().catch(() => {});
  const typeFilter  = ((req.query.type as string) ?? "ALL").toUpperCase();
  const minVolRatio = parseFloat((req.query.minVolRatio as string) ?? "1.0");
  const minStrength = parseInt((req.query.minStrength  as string) ?? "1", 10);
  const refresh     = req.query.refresh === "true";

  // Serve from cache unless forced refresh
  if (cache && Date.now() < cache.expiresAt && !refresh) {
    const results = filterResults(cache.data, typeFilter, minVolRatio, minStrength);
    res.json({ breakouts: results, total: results.length, cached: true, computedAt: new Date(cache.expiresAt - TTL).toISOString() });
    return;
  }

  // Process all universe stocks
  const tasks = STOCK_UNIVERSE.map(stock => async (): Promise<BreakoutResult | null> => {
    try {
      const bars = await fetchHistoricalBars(stock.yahooSymbol, "3mo");
      if (!bars || bars.length < 30) return null;
      return detectBreakout(bars, {
        symbol: stock.symbol, name: stock.name,
        sector: stock.sector, exchange: stock.exchange,
      });
    } catch { return null; }
  });

  const rawResults = await pool(tasks, 5);
  const breakouts = rawResults
    .filter((r): r is BreakoutResult => r !== null)
    .sort((a, b) => {
      // Priority: confirmed breakouts first, then by volume ratio
      const typePriority = (t: BreakoutType) =>
        t === "BULLISH_BREAKOUT" ? 0 : t === "BEARISH_BREAKDOWN" ? 1 : 2;
      const tp = typePriority(a.breakoutType) - typePriority(b.breakoutType);
      return tp !== 0 ? tp : b.volRatio - a.volRatio;
    });

  cache = { data: breakouts, expiresAt: Date.now() + TTL };

  const results = filterResults(breakouts, typeFilter, minVolRatio, minStrength);
  res.json({
    breakouts: results, total: results.length,
    cached: false, computedAt: new Date().toISOString(),
  });
});

function filterResults(
  data: BreakoutResult[], type: string, minVolRatio: number, minStrength: number,
): BreakoutResult[] {
  return data.filter(b => {
    if (type !== "ALL" && b.breakoutType !== type) return false;
    if (b.volRatio < minVolRatio) return false;
    if (b.levelStrength < minStrength) return false;
    return true;
  });
}

export default router;
