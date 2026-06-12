import { Router } from "express";
import { fetchHistoricalBars } from "../lib/yahooFetcher.js";
import { STOCK_UNIVERSE } from "../lib/stockUniverse.js";
import { logger } from "../lib/logger.js";
import { refreshStaleStocks } from "../lib/dataRefresher.js";

const router = Router();

// ─── Types ────────────────────────────────────────────────────────────────────

export type ClimaxType =
  | "CLIMAX_TOP"     // huge volume + wide bar + bearish close near recent high
  | "CLIMAX_BOTTOM"  // huge volume + wide bar + bullish close near recent low
  | "VOL_SURGE_UP"   // extreme volume on an up day, still unresolved
  | "VOL_SURGE_DOWN"; // extreme volume on a down day, still unresolved

export interface ClimaxResult {
  symbol:         string;
  name:           string;
  sector:         string;
  exchange:       string;
  currentPrice:   number;
  open:           number;
  high:           number;
  low:            number;
  close:          number;
  changePct:      number;
  climaxType:     ClimaxType;
  volume:         number;
  avgVolume20:    number;
  volRatio:       number;          // volume / avgVolume20
  barSpread:      number;          // high - low (absolute)
  avgSpread20:    number;          // avg high-low of last 20 bars
  spreadRatio:    number;          // barSpread / avgSpread20
  closePosition:  number;          // 0=bottom of bar, 1=top (close relative to range)
  daysAgo:        number;          // 0 = most recent bar
  w52High:        number;
  w52Low:         number;
  pctFrom52High:  number;
  pctFrom52Low:   number;
  computedAt:     string;
}

export interface ClimaxResponse {
  climaxes:   ClimaxResult[];
  total:      number;
  cached:     boolean;
  computedAt: string;
}

// ─── Cache ────────────────────────────────────────────────────────────────────

let cache: { data: ClimaxResponse; at: number } | null = null;
const CACHE_TTL = 15 * 60 * 1000;

// ─── Constants ────────────────────────────────────────────────────────────────

const MIN_VOL_RATIO    = 2.5;  // volume must be ≥ 2.5× average
const MIN_SPREAD_RATIO = 1.4;  // bar spread must be ≥ 1.4× average spread
const LOOKBACK_BARS    = 20;   // avg window
const MAX_DAYS_AGO     = 5;    // only consider recent climaxes

// ─── Detector ─────────────────────────────────────────────────────────────────

function detectClimax(
  bars: Array<{ date: string; open: number; high: number; low: number; close: number; volume: number }>,
  symbol: string, name: string, sector: string, exchange: string,
): ClimaxResult | null {
  if (bars.length < LOOKBACK_BARS + 5) return null;

  const n = bars.length;

  // Compute 52-week stats from all bars
  const w52High = Math.max(...bars.slice(-252).map(b => b.high));
  const w52Low  = Math.min(...bars.slice(-252).map(b => b.low));

  // Try each of the last MAX_DAYS_AGO bars (most recent first)
  for (let daysAgo = 0; daysAgo <= Math.min(MAX_DAYS_AGO, n - LOOKBACK_BARS - 1); daysAgo++) {
    const barIdx = n - 1 - daysAgo;
    const bar    = bars[barIdx];

    // Reference window: 20 bars ending just before this bar
    const refBars   = bars.slice(barIdx - LOOKBACK_BARS, barIdx);
    const avgVolume = refBars.reduce((s, b) => s + b.volume, 0) / refBars.length;
    const avgSpread = refBars.reduce((s, b) => s + (b.high - b.low), 0) / refBars.length;

    if (avgVolume < 10_000) continue; // skip illiquid
    if (bar.volume === 0)   continue;

    const volRatio    = bar.volume / avgVolume;
    const barSpread   = bar.high - bar.low;
    const spreadRatio = avgSpread > 0 ? barSpread / avgSpread : 0;

    if (volRatio < MIN_VOL_RATIO) continue;
    if (spreadRatio < MIN_SPREAD_RATIO) continue;

    // Where did price close within the bar? 0 = very bottom, 1 = very top
    const closePos = barSpread > 0
      ? (bar.close - bar.low) / barSpread
      : 0.5;

    // 10-bar recent high / low context
    const recentBars = bars.slice(Math.max(0, barIdx - 10), barIdx + 1);
    const recentHigh = Math.max(...recentBars.map(b => b.high));
    const recentLow  = Math.min(...recentBars.map(b => b.low));

    const nearRecentHigh = bar.high >= recentHigh * 0.98;
    const nearRecentLow  = bar.low  <= recentLow  * 1.02;

    const changePct = parseFloat(((bar.close - bar.open) / bar.open * 100).toFixed(2));
    const pctFrom52High = parseFloat(((bar.close - w52High) / w52High * 100).toFixed(2));
    const pctFrom52Low  = parseFloat(((bar.close - w52Low)  / w52Low  * 100).toFixed(2));

    let climaxType: ClimaxType;

    if (closePos <= 0.35 && nearRecentHigh) {
      // Bearish close (in lower third) near a recent high → climax top / selling exhaustion
      climaxType = "CLIMAX_TOP";
    } else if (closePos >= 0.65 && nearRecentLow) {
      // Bullish close (in upper third) near a recent low → climax bottom / buying exhaustion
      climaxType = "CLIMAX_BOTTOM";
    } else if (bar.close >= bar.open) {
      // Wide up-bar with huge volume — unresolved, bullish surge
      climaxType = "VOL_SURGE_UP";
    } else {
      // Wide down-bar with huge volume — unresolved, bearish surge
      climaxType = "VOL_SURGE_DOWN";
    }

    return {
      symbol, name, sector, exchange,
      currentPrice:  parseFloat(bar.close.toFixed(2)),
      open:          parseFloat(bar.open.toFixed(2)),
      high:          parseFloat(bar.high.toFixed(2)),
      low:           parseFloat(bar.low.toFixed(2)),
      close:         parseFloat(bar.close.toFixed(2)),
      changePct,
      climaxType,
      volume:        bar.volume,
      avgVolume20:   Math.round(avgVolume),
      volRatio:      parseFloat(volRatio.toFixed(1)),
      barSpread:     parseFloat(barSpread.toFixed(2)),
      avgSpread20:   parseFloat(avgSpread.toFixed(2)),
      spreadRatio:   parseFloat(spreadRatio.toFixed(1)),
      closePosition: parseFloat(closePos.toFixed(2)),
      daysAgo,
      w52High:       parseFloat(w52High.toFixed(2)),
      w52Low:        parseFloat(w52Low.toFixed(2)),
      pctFrom52High,
      pctFrom52Low,
      computedAt: new Date().toISOString(),
    };
  }

  return null;
}

// ─── Pool ─────────────────────────────────────────────────────────────────────

async function poolMap<T, R>(
  items: T[], concurrency: number, fn: (item: T) => Promise<R>,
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

router.get("/signals/volume-climax", async (req, res) => {
  refreshStaleStocks().catch(() => {});
  const refresh = req.query.refresh === "true";
  const typeFilter = (req.query.type as string | undefined) ?? "ALL";

  if (!refresh && cache && Date.now() - cache.at < CACHE_TTL) {
    const climaxes = typeFilter === "ALL"
      ? cache.data.climaxes
      : cache.data.climaxes.filter(c => c.climaxType === typeFilter);
    return res.json({ ...cache.data, climaxes, cached: true });
  }

  try {
    const rawResults: ClimaxResult[] = [];

    await poolMap(STOCK_UNIVERSE, 5, async (stock) => {
      try {
        const bars = await fetchHistoricalBars(stock.yahooSymbol, "3mo");
        const r = detectClimax(bars, stock.symbol, stock.name, stock.sector, stock.exchange);
        if (r) rawResults.push(r);
      } catch (err) {
        logger.warn({ symbol: stock.symbol, err }, "volume climax scan failed");
      }
    });

    // Sort: CLIMAX_TOP & CLIMAX_BOTTOM first (more actionable), then surges; within each by volRatio desc
    const rankOrder: Record<ClimaxType, number> = {
      CLIMAX_TOP:    0,
      CLIMAX_BOTTOM: 1,
      VOL_SURGE_UP:  2,
      VOL_SURGE_DOWN: 3,
    };
    rawResults.sort((a, b) => {
      const ro = rankOrder[a.climaxType] - rankOrder[b.climaxType];
      return ro !== 0 ? ro : b.volRatio - a.volRatio;
    });

    const response: ClimaxResponse = {
      climaxes:   rawResults,
      total:      rawResults.length,
      cached:     false,
      computedAt: new Date().toISOString(),
    };

    cache = { data: response, at: Date.now() };

    const climaxes = typeFilter === "ALL"
      ? rawResults
      : rawResults.filter(c => c.climaxType === typeFilter);
    return res.json({ ...response, climaxes, cached: false });
  } catch (err) {
    logger.error({ err }, "volume climax route error");
    return res.status(500).json({ error: "Failed to compute volume climax" });
  }
});

export default router;
