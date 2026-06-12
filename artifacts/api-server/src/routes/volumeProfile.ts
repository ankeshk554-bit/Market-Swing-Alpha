import { Router } from "express";
import YahooFinance from "yahoo-finance2";
import { z } from "zod/v4";
import { logger } from "../lib/logger.js";
import { refreshStaleStocks } from "../lib/dataRefresher.js";

const router = Router();
const yf = new YahooFinance();

// ─── Types ─────────────────────────────────────────────────────────────────────

export interface ProfileBin {
  priceMin:   number;   // lower edge of bin
  priceMax:   number;   // upper edge of bin
  priceMid:   number;   // centre label
  tpo:        number;   // count of 5-min bars touching this bin
  isPOC:      boolean;
  isVAH:      boolean;
  isVAL:      boolean;
  isInVA:     boolean;  // inside Value Area
}

export interface VolumeProfileResponse {
  symbol:      string;
  name:        string;
  currentPrice: number;
  sessionDate: string;   // YYYY-MM-DD of session used
  binSize:     number;
  poc:         number;
  vah:         number;
  val:         number;
  totalBars:   number;
  priceHigh:   number;
  priceLow:    number;
  bins:        ProfileBin[];
  isMostRecent: boolean;  // true = today, false = last trading session
  cached:      boolean;
  computedAt:  string;
}

// ─── In-memory cache (10 min) ──────────────────────────────────────────────────

let cache: { data: VolumeProfileResponse; at: number } | null = null;
const CACHE_TTL = 10 * 60 * 1000;

// ─── Core computation ──────────────────────────────────────────────────────────

function computeProfile(
  bars: Array<{ date: Date; open: number; high: number; low: number; close: number }>,
  binSize: number,
): { bins: ProfileBin[]; poc: number; vah: number; val: number } {
  if (bars.length === 0) return { bins: [], poc: 0, vah: 0, val: 0 };

  // 1. Determine price range (rounded to bin boundaries)
  const allLows  = bars.map(b => b.low);
  const allHighs = bars.map(b => b.high);
  const globalLow  = Math.floor(Math.min(...allLows)  / binSize) * binSize;
  const globalHigh = Math.ceil(Math.max(...allHighs) / binSize) * binSize;

  // 2. Build bin → TPO map
  const binCount = Math.round((globalHigh - globalLow) / binSize);
  const tpo = new Array<number>(binCount).fill(0);

  for (const bar of bars) {
    // Each 5-min bar "touches" every bin its range overlaps
    const startBin = Math.floor((bar.low  - globalLow) / binSize);
    const endBin   = Math.floor((bar.high - globalLow) / binSize);
    for (let b = Math.max(0, startBin); b <= Math.min(binCount - 1, endBin); b++) {
      tpo[b]++;
    }
  }

  // 3. POC = bin with highest TPO
  let pocIdx = 0;
  for (let i = 1; i < tpo.length; i++) {
    if (tpo[i] > tpo[pocIdx]) pocIdx = i;
  }

  // 4. Value Area = 70% of total TPO, expanding up/down from POC
  const totalTPO = tpo.reduce((s, t) => s + t, 0);
  const vaTarget = totalTPO * 0.70;
  let vaTPO = tpo[pocIdx];
  let lo = pocIdx, hi = pocIdx;
  while (vaTPO < vaTarget && (lo > 0 || hi < binCount - 1)) {
    const addUp   = hi + 1 < binCount ? tpo[hi + 1] : -1;
    const addDown = lo - 1 >= 0       ? tpo[lo - 1] : -1;
    if (addUp === -1 && addDown === -1) break;
    if (addUp >= addDown) { hi++; vaTPO += tpo[hi]; }
    else                  { lo--; vaTPO += tpo[lo]; }
  }

  const bins: ProfileBin[] = tpo.map((t, i) => {
    const priceMin = globalLow + i * binSize;
    const priceMax = priceMin + binSize;
    return {
      priceMin,
      priceMax,
      priceMid: parseFloat((priceMin + binSize / 2).toFixed(0)),
      tpo: t,
      isPOC:   i === pocIdx,
      isVAH:   i === hi,
      isVAL:   i === lo,
      isInVA:  i >= lo && i <= hi,
    };
  });

  const poc = globalLow + pocIdx * binSize + binSize / 2;
  const vah = globalLow + hi * binSize + binSize;
  const val = globalLow + lo * binSize;

  return { bins, poc, vah, val };
}

// ─── Route ────────────────────────────────────────────────────────────────────

router.get("/market/volume-profile", async (req, res) => {
  refreshStaleStocks().catch(() => {});
  const refresh = req.query.refresh === "true";

  if (!refresh && cache && Date.now() - cache.at < CACHE_TTL) {
    return res.json({ ...cache.data, cached: true });
  }

  try {
    // Fetch 5 days to guarantee we always get at least 1 trading day of data
    const period1 = new Date(Date.now() - 7 * 24 * 3600 * 1000)
      .toISOString().split("T")[0];

    const result = await yf.chart("^NSEI", {
      period1,
      interval: "5m",
    });

    const allBars = (result.quotes ?? []).filter(
      q => q.close != null && q.open != null && q.high != null && q.low != null,
    ) as Array<{ date: Date; open: number; high: number; low: number; close: number; volume: number }>;

    if (allBars.length === 0) {
      return res.status(503).json({ error: "No intraday data available" });
    }

    // Group bars by trading date (IST = UTC+5:30)
    const byDate = new Map<string, typeof allBars>();
    for (const bar of allBars) {
      // Shift to IST by adding 5.5h
      const ist = new Date(bar.date.getTime() + 5.5 * 3600 * 1000);
      const dateKey = ist.toISOString().split("T")[0];
      if (!byDate.has(dateKey)) byDate.set(dateKey, []);
      byDate.get(dateKey)!.push(bar);
    }

    // Use the most recent full trading day
    const sortedDates = [...byDate.keys()].sort();
    const todayIST = new Date(Date.now() + 5.5 * 3600 * 1000)
      .toISOString().split("T")[0];
    const sessionDate  = sortedDates[sortedDates.length - 1];
    const sessionBars  = byDate.get(sessionDate)!;
    const isMostRecent = sessionDate === todayIST;

    // Adaptive bin size: aim for ~80 bins across the day's range
    const dayHigh = Math.max(...sessionBars.map(b => b.high ?? 0));
    const dayLow  = Math.min(...sessionBars.map(b => b.low ?? Infinity));
    const range   = dayHigh - dayLow;
    let binSize   = 10;  // default
    if      (range > 600) binSize = 25;
    else if (range > 300) binSize = 10;
    else if (range > 150) binSize = 5;
    else                  binSize = 2;

    const { bins, poc, vah, val } = computeProfile(sessionBars, binSize);

    const currentPrice = sessionBars[sessionBars.length - 1].close ?? 0;

    const response: VolumeProfileResponse = {
      symbol:       "^NSEI",
      name:         "NIFTY 50",
      currentPrice,
      sessionDate,
      binSize,
      poc:          parseFloat(poc.toFixed(0)),
      vah:          parseFloat(vah.toFixed(0)),
      val:          parseFloat(val.toFixed(0)),
      totalBars:    sessionBars.length,
      priceHigh:    parseFloat(dayHigh.toFixed(0)),
      priceLow:     parseFloat(dayLow.toFixed(0)),
      bins,
      isMostRecent,
      cached:       false,
      computedAt:   new Date().toISOString(),
    };

    cache = { data: response, at: Date.now() };
    return res.json(response);
  } catch (err) {
    logger.error({ err }, "volume-profile error");
    return res.status(500).json({ error: "Failed to compute volume profile" });
  }
});

export default router;
