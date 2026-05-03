import { db, watchlistTable } from "@workspace/db";
import { broadcastEvent } from "./sseManager.js";
import { fetchHistoricalBars } from "../lib/yahooFetcher.js";
import { logger } from "./logger.js";
import type { VWAPScanEntry } from "../routes/screener.js";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface WatchlistAlert {
  symbol: string;
  name: string;
  currentPrice: number;
  vwap: number;
  distancePct: number;
  score: number;
  isPullback: boolean;
  mtfAlignment: string;
  alertType: "PULLBACK" | "VWAP_CROSS" | "BREAKOUT";
  regime: string;
  title: string;
  body: string;
  timestamp: string;
}

// ─── In-memory state ──────────────────────────────────────────────────────────

const alertHistory: WatchlistAlert[] = [];
const MAX_HISTORY = 100;

// Per-symbol cooldown: don't re-fire the same symbol within 30 minutes
const cooldownMap = new Map<string, number>();
const COOLDOWN_MS = 30 * 60 * 1000;

// Regime cache: recompute at most every 20 minutes
let regimeCache: { regime: string; expiresAt: number } | null = null;

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function getNiftyRegime(): Promise<string> {
  if (regimeCache && Date.now() < regimeCache.expiresAt) return regimeCache.regime;
  try {
    const bars = await fetchHistoricalBars("^NSEI", "1y");
    if (!bars.length) return "UNKNOWN";
    const closes = bars.map(b => b.close);
    function ema(data: number[], period: number): number {
      if (data.length < period) return data[data.length - 1];
      const k = 2 / (period + 1);
      let v = data.slice(0, period).reduce((a, b) => a + b, 0) / period;
      for (let i = period; i < data.length; i++) v = data[i] * k + v * (1 - k);
      return v;
    }
    const price  = closes[closes.length - 1];
    const ema50  = ema(closes, 50);
    const ema200 = ema(closes, 200);
    const aboveEma200 = price > ema200;
    const goldenCross = ema50  > ema200;
    let regime: string;
    if      ( aboveEma200 &&  goldenCross) regime = "BULL";
    else if ( aboveEma200 && !goldenCross) regime = "CAUTION";
    else if (!aboveEma200 && !goldenCross) regime = "BEAR";
    else                                   regime = "RECOVERY";
    regimeCache = { regime, expiresAt: Date.now() + 20 * 60 * 1000 };
    return regime;
  } catch {
    return "UNKNOWN";
  }
}

export function getAlertHistory(): WatchlistAlert[] {
  return [...alertHistory].reverse();
}

// ─── Main check ───────────────────────────────────────────────────────────────

export async function checkWatchlistPullbacks(
  vwapResults: VWAPScanEntry[]
): Promise<WatchlistAlert[]> {
  try {
    const watchlistItems = await db
      .select({ symbol: watchlistTable.symbol, name: watchlistTable.name })
      .from(watchlistTable);

    if (watchlistItems.length === 0) return [];

    const watchSymbols = new Set(watchlistItems.map(w => w.symbol));
    const nameMap      = new Map(watchlistItems.map(w => [w.symbol, w.name]));
    const regime       = await getNiftyRegime();
    const now          = Date.now();
    const triggered: WatchlistAlert[] = [];

    for (const entry of vwapResults) {
      if (!watchSymbols.has(entry.symbol)) continue;

      // Skip cooldown
      const lastFired = cooldownMap.get(entry.symbol) ?? 0;
      if (now - lastFired < COOLDOWN_MS) continue;

      // Determine alert type
      let alertType: WatchlistAlert["alertType"] | null = null;

      if (entry.isPullback) {
        // Classic VWAP pullback — 0–2.5% above, rising slope, buying flow
        alertType = "PULLBACK";
      } else if (
        entry.aboveVwap &&
        entry.distancePct >= 0 &&
        entry.distancePct < 0.6 &&
        entry.slope === "rising"
      ) {
        // Fresh VWAP cross-up
        alertType = "VWAP_CROSS";
      } else if (entry.score >= 4 && entry.vwapSignal === "BULLISH") {
        // High-conviction breakout
        alertType = "BREAKOUT";
      }

      if (!alertType) continue;

      // Regime awareness: skip long setups in BEAR regime
      if (regime === "BEAR" && entry.vwapSignal === "BULLISH") continue;

      const emoji =
        alertType === "PULLBACK"   ? "📈" :
        alertType === "VWAP_CROSS" ? "⚡" : "🚀";

      const alertTypeLabel =
        alertType === "PULLBACK"   ? "Pullback Alert" :
        alertType === "VWAP_CROSS" ? "VWAP Cross Up"  : "Breakout Alert";

      const distStr = `${entry.distancePct >= 0 ? "+" : ""}${entry.distancePct.toFixed(1)}%`;
      const alert: WatchlistAlert = {
        symbol:       entry.symbol,
        name:         nameMap.get(entry.symbol) ?? entry.symbol,
        currentPrice: entry.currentPrice,
        vwap:         entry.vwap,
        distancePct:  entry.distancePct,
        score:        entry.score,
        isPullback:   entry.isPullback,
        mtfAlignment: entry.mtfAlignment,
        alertType,
        regime,
        title: `${emoji} ${alertTypeLabel}: ${entry.symbol}`,
        body:  `₹${entry.currentPrice.toFixed(2)} | ${distStr} vs VWAP | Score ${entry.score} | ${regime} regime`,
        timestamp: new Date().toISOString(),
      };

      // Record cooldown and history
      cooldownMap.set(entry.symbol, now);
      alertHistory.push(alert);
      if (alertHistory.length > MAX_HISTORY) alertHistory.shift();

      // Broadcast over SSE
      broadcastEvent({ type: "watchlist_alert", data: { ...alert } });

      logger.info(
        { symbol: alert.symbol, alertType, score: alert.score, regime },
        "Watchlist pullback alert fired"
      );
      triggered.push(alert);
    }

    return triggered;
  } catch (err) {
    logger.error({ err }, "watchlistAlertEngine: error in checkWatchlistPullbacks");
    return [];
  }
}
