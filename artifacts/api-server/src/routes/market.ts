import { Router } from "express";
import { db, stocksTable } from "@workspace/db";
import { desc, asc, eq } from "drizzle-orm";
import { fetchQuote, fetchHistoricalBars } from "../lib/yahooFetcher.js";
import { INDEX_UNIVERSE, STOCK_UNIVERSE } from "../lib/stockUniverse.js";
import { refreshStaleStocks } from "../lib/dataRefresher.js";
import {
  getCachedFyersQuote,
  getFyersStatus,
  refreshFyersQuoteSnapshot,
} from "../lib/fyers.js";

const router = Router();

// GET /api/market/overview
router.get("/market/overview", async (req, res) => {
  // Refresh stale prices in background (no await — don't block response)
  refreshStaleStocks().catch(() => {});

  // Fetch indices
  const fyersStatus = getFyersStatus();
  const fyersConfigured = fyersStatus.configured;
  const fyersAuthorized = fyersStatus.authorized;
  if (fyersAuthorized) {
    await refreshFyersQuoteSnapshot(INDEX_UNIVERSE.map((index) => index.symbol));
  }
  const indices = await Promise.all(
    INDEX_UNIVERSE.map(async idx => {
      const fyersQuote = getCachedFyersQuote(idx.symbol);
      if (fyersQuote) {
        const value = fyersQuote.lp;
        const change = fyersQuote.ch ?? (fyersQuote.pc === null ? 0 : value - fyersQuote.pc);
        const changePct = fyersQuote.chp ??
          (fyersQuote.pc ? (change / fyersQuote.pc) * 100 : 0);
        return {
          symbol: idx.symbol,
          name: idx.name,
          value: parseFloat(value.toFixed(2)),
          change: parseFloat(change.toFixed(2)),
          changePct: parseFloat(changePct.toFixed(2)),
          high: fyersQuote.h ?? value * 1.005,
          low: fyersQuote.l ?? value * 0.995,
          source: "FYERS",
          asOf: new Date(fyersQuote.ts).toISOString(),
        };
      }
      if (fyersConfigured) return null;

      const q = await fetchQuote(idx.yahooSymbol);
      if (!q) return null;
      return {
        symbol: idx.symbol,
        name: idx.name,
        value: parseFloat(q.regularMarketPrice.toFixed(2)),
        change: parseFloat(q.regularMarketChange.toFixed(2)),
        changePct: parseFloat(q.regularMarketChangePercent.toFixed(2)),
        high: q.regularMarketPrice * 1.005, // approximate since not always available
        low: q.regularMarketPrice * 0.995,
        source: "Yahoo Finance",
        asOf: new Date().toISOString(),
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
  refreshStaleStocks().catch(() => {});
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

// GET /api/market/regime  — Nifty 50 EMA50/200 golden-cross / death-cross regime
router.get("/market/regime", async (_req, res) => {
  refreshStaleStocks().catch(() => {});
  try {
    const bars = await fetchHistoricalBars("^NSEI", "1y");
    if (!bars.length) {
      res.json({ ok: false, error: "No Nifty 50 data" });
      return;
    }
    const closes: number[] = bars.map((b: { close: number }) => b.close);
    const fyersStatus = getFyersStatus();
    const fyersConfigured = fyersStatus.configured;
    const fyersAuthorized = fyersStatus.authorized;
    if (fyersConfigured && !fyersAuthorized) {
      res.json({ ok: false, error: "FYERS authorization expired; reconnect to resume market data" });
      return;
    }
    if (fyersAuthorized) await refreshFyersQuoteSnapshot(["^NSEI"]);
    const fyersQuote = getCachedFyersQuote("^NSEI");
    if (fyersConfigured && !fyersQuote) {
      res.json({ ok: false, error: "Waiting for a FYERS Nifty 50 quote" });
      return;
    }
    const yahooQuote = fyersConfigured || fyersQuote ? null : await fetchQuote("^NSEI");
    const price = fyersQuote?.lp ?? yahooQuote?.regularMarketPrice ?? closes[closes.length - 1];

    // Helper: compute final EMA value
    function computeEma(data: number[], period: number): number {
      if (data.length < period) return data[data.length - 1];
      const k = 2 / (period + 1);
      let ema = data.slice(0, period).reduce((a: number, b: number) => a + b, 0) / period;
      for (let i = period; i < data.length; i++) ema = data[i] * k + ema * (1 - k);
      return ema;
    }

    // Helper: compute full EMA series (returns values from index=period onwards)
    function computeEmaSeries(data: number[], period: number): number[] {
      if (data.length < period) return [];
      const k = 2 / (period + 1);
      const series: number[] = [];
      let ema = data.slice(0, period).reduce((a: number, b: number) => a + b, 0) / period;
      for (let i = period; i < data.length; i++) {
        ema = data[i] * k + ema * (1 - k);
        series.push(ema);
      }
      return series;
    }

    const ema20  = computeEma(closes, 20);
    const ema50  = computeEma(closes, 50);
    const ema200 = computeEma(closes, 200);

    const aboveEma20  = price > ema20;
    const aboveEma50  = price > ema50;
    const aboveEma200 = price > ema200;
    const goldenCross = ema50 > ema200;   // EMA50 above EMA200

    // EMA50 slope over last 5 sessions
    const ema50Series = computeEmaSeries(closes, 50);
    const ema50Slope  = ema50Series.length >= 6
      ? parseFloat(((ema50Series[ema50Series.length - 1] - ema50Series[ema50Series.length - 6]) / ema50Series[ema50Series.length - 6] * 100).toFixed(3))
      : 0;

    // 4-state regime classification
    type Regime = "BULL" | "CAUTION" | "BEAR" | "RECOVERY";
    let regime: Regime;
    if      ( aboveEma200 &&  goldenCross) regime = "BULL";
    else if ( aboveEma200 && !goldenCross) regime = "CAUTION";
    else if (!aboveEma200 && !goldenCross) regime = "BEAR";
    else                                   regime = "RECOVERY";

    // 52-week stats
    const high52w = parseFloat(Math.max(...closes).toFixed(2));
    const low52w  = parseFloat(Math.min(...closes).toFixed(2));
    const range52w = high52w - low52w;
    const positionIn52w = range52w > 0 ? parseFloat(((price - low52w) / range52w * 100).toFixed(1)) : 50;

    // Day & week change
    const changePct    = fyersQuote?.chp ?? yahooQuote?.regularMarketChangePercent ??
      (bars.length >= 2
        ? parseFloat(((price - bars[bars.length - 2].close) / bars[bars.length - 2].close * 100).toFixed(2))
        : 0);
    const weekAgoPx    = closes.length >= 6 ? closes[closes.length - 6] : closes[0];
    const weekChangePct = parseFloat(((price - weekAgoPx) / weekAgoPx * 100).toFixed(2));

    // Sparkline: last 30 closes
    const sparkline = bars.slice(-30).map((b: { date: Date | string; close: number }) => ({
      date:  typeof b.date === "string" ? b.date : (b.date as Date).toISOString().split("T")[0],
      close: parseFloat(b.close.toFixed(2)),
    }));

    const adviceMap: Record<Regime, string> = {
      BULL:     "Nifty in confirmed uptrend — EMA50 above EMA200 (Golden Cross). Safe to take long swings. Prefer Score ≥ 3 VWAP entries.",
      CAUTION:  "Price above EMA200 but EMA50 still below (Death Cross active). Trade smaller. Only take the strongest setups (Score ≥ 4).",
      BEAR:     "Nifty below EMA200 with EMA50 also below (Death Cross). Avoid new longs. Reduce size. Wait for Nifty to reclaim EMA200.",
      RECOVERY: "Nifty below EMA200 but EMA50 still above — transitional. Be selective. Trade only Score ≥ 4 setups with MTF alignment.",
    };

    res.json({
      ok:           true,
      price:        parseFloat(price.toFixed(2)),
      source:       fyersQuote ? "FYERS" : yahooQuote ? "Yahoo Finance" : "Historical bars",
      symbol:       "^NSEI",
      ema20:        parseFloat(ema20.toFixed(2)),
      ema50:        parseFloat(ema50.toFixed(2)),
      ema200:       parseFloat(ema200.toFixed(2)),
      aboveEma20,
      aboveEma50,
      aboveEma200,
      goldenCross,
      ema50Slope,
      regime,
      signal:       regime === "BULL" ? "BULL" : regime === "BEAR" ? "BEAR" : "SIDEWAYS",
      advice:       adviceMap[regime],
      changePct,
      weekChangePct,
      high52w,
      low52w,
      positionIn52w,
      sparkline,
      asOf:         fyersQuote ? new Date(fyersQuote.ts).toISOString() : bars[bars.length - 1].date,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: "Failed to fetch regime data" });
  }
});

// ─── Stock Heatmap ────────────────────────────────────────────────────────────

const MARKET_CAP_CR: Record<string, number> = {
  RELIANCE: 1800000, TCS: 1400000, HDFCBANK: 1200000, BHARTIARTL: 900000,
  ICICIBANK: 850000, SBIN: 700000, INFY: 650000, BAJFINANCE: 600000,
  HINDUNILVR: 550000, LT: 500000, LICI: 500000, KOTAKBANK: 480000,
  ITC: 450000, HCLTECH: 430000, MARUTI: 390000, AXISBANK: 380000,
  SUNPHARMA: 380000, TATAMOTORS: 370000, ULTRACEMCO: 350000, NTPC: 320000,
  BAJAJFINSV: 300000, ONGC: 300000, ADANIPORTS: 280000, ASIANPAINT: 280000,
  WIPRO: 280000, TITAN: 250000, POWERGRID: 270000, COALINDIA: 250000,
  HAL: 200000, ZOMATO: 200000, DIVISLAB: 200000, NESTLEIND: 230000,
  TATASTEEL: 180000, DRREDDY: 190000, CIPLA: 180000, HINDALCO: 170000,
  INDUSINDBK: 150000, ADANIGREEN: 150000, GRASIM: 150000, JSWSTEEL: 160000,
  HDFCLIFE: 140000, LTIM: 140000, TECHM: 140000, BRITANNIA: 130000,
  BPCL: 130000, CHOLAFIN: 120000, TVSMOTOR: 120000, PIDILITIND: 120000,
  EICHER: 120000, BEL: 100000, PERSISTENT: 90000, CANBK: 90000,
  MPHASIS: 80000, MUTHOOTFIN: 80000, IRCTC: 80000, BANDHANBNK: 70000,
  SBICARD: 70000, IDEA: 60000, NYKAA: 40000, PAYTM: 50000,
  TATACHEM: 50000, TATACOMM: 50000, TATAELXSI: 40000, IRB: 30000,
  "BAJAJ-AUTO": 250000, KOTAKBANK2: 480000,
};
const DEFAULT_MCAP = 50000;

router.get("/market/heatmap", async (_req, res) => {
  const stocks = await db.select().from(stocksTable);
  const data = stocks
    .filter(s => s.currentPrice != null)
    .map(s => ({
      symbol:    s.symbol,
      name:      s.name,
      sector:    s.sector,
      price:     s.currentPrice,
      change:    s.change ?? 0,
      changePct: s.changePct ?? 0,
      marketCap: MARKET_CAP_CR[s.symbol] ?? DEFAULT_MCAP,
    }))
    .sort((a, b) => b.marketCap - a.marketCap);
  res.json({ stocks: data, asOf: new Date().toISOString() });
});

// ─── Sector Rotation Cache ────────────────────────────────────────────────────

interface SectorEntry {
  sector: string;
  emoji: string;
  ret1w: number;
  ret1m: number;
  ret3m: number;
  momentum: number;
  phase: "Leading" | "Improving" | "Weakening" | "Lagging";
  stockCount: number;
}

let sectorRotCache: { data: SectorEntry[]; expiresAt: number } | null = null;
const SECTOR_ROT_TTL = 20 * 60 * 1000; // 20 min

const SECTOR_CONFIG: { sector: string; emoji: string; symbols: string[] }[] = [
  { sector: "Banking",  emoji: "🏦", symbols: ["HDFCBANK.NS", "ICICIBANK.NS", "SBIN.NS", "AXISBANK.NS", "KOTAKBANK.NS"] },
  { sector: "IT",       emoji: "💻", symbols: ["TCS.NS", "INFY.NS", "HCLTECH.NS", "WIPRO.NS", "TECHM.NS"] },
  { sector: "Energy",   emoji: "⚡", symbols: ["RELIANCE.NS", "ONGC.NS", "NTPC.NS", "POWERGRID.NS"] },
  { sector: "Auto",     emoji: "🚗", symbols: ["MARUTI.NS", "TATAMOTORS.NS", "BAJAJ-AUTO.NS", "TVSMOTOR.NS"] },
  { sector: "Pharma",   emoji: "💊", symbols: ["SUNPHARMA.NS", "DRREDDY.NS", "CIPLA.NS", "DIVISLAB.NS"] },
  { sector: "FMCG",     emoji: "🛒", symbols: ["HINDUNILVR.NS", "ITC.NS", "NESTLEIND.NS", "BRITANNIA.NS"] },
  { sector: "Metals",   emoji: "🔩", symbols: ["TATASTEEL.NS", "HINDALCO.NS", "JSWSTEEL.NS", "COALINDIA.NS"] },
  { sector: "NBFC",     emoji: "💳", symbols: ["BAJFINANCE.NS", "BAJAJFINSV.NS", "CHOLAFIN.NS", "MUTHOOTFIN.NS"] },
  { sector: "Telecom",  emoji: "📡", symbols: ["BHARTIARTL.NS", "IDEA.NS", "TATACOMM.NS"] },
  { sector: "Infra",    emoji: "🏗️", symbols: ["LT.NS", "ADANIPORTS.NS", "ADANIGREEN.NS", "IRB.NS"] },
];

// GET /api/market/sector-rotation
router.get("/market/sector-rotation", async (_req, res) => {
  refreshStaleStocks().catch(() => {});
  if (sectorRotCache && Date.now() < sectorRotCache.expiresAt) {
    res.json({ sectors: sectorRotCache.data, cached: true, asOf: new Date(sectorRotCache.expiresAt - SECTOR_ROT_TTL).toISOString() });
    return;
  }

  const results = await Promise.all(
    SECTOR_CONFIG.map(async ({ sector, emoji, symbols }) => {
      const barArrays = await Promise.all(
        symbols.map(sym => fetchHistoricalBars(sym, "3mo").catch((): Awaited<ReturnType<typeof fetchHistoricalBars>> => []))
      );
      const valid = barArrays.filter(b => b.length >= 22);
      if (valid.length === 0) return null;

      const rets = valid.map(bars => {
        const last = bars[bars.length - 1].close;
        const p1w  = bars.length >= 6  ? bars[bars.length - 6].close  : bars[0].close;
        const p1m  = bars.length >= 22 ? bars[bars.length - 22].close : bars[0].close;
        const p3m  = bars[0].close;
        return {
          ret1w: (last - p1w) / p1w * 100,
          ret1m: (last - p1m) / p1m * 100,
          ret3m: (last - p3m) / p3m * 100,
        };
      });

      const avg = (vals: number[]) => vals.reduce((a, b) => a + b, 0) / vals.length;
      const ret1w    = parseFloat(avg(rets.map(r => r.ret1w)).toFixed(2));
      const ret1m    = parseFloat(avg(rets.map(r => r.ret1m)).toFixed(2));
      const ret3m    = parseFloat(avg(rets.map(r => r.ret3m)).toFixed(2));
      const momentum = parseFloat((ret1w * 0.5 + ret1m * 0.5).toFixed(2));
      const phase: SectorEntry["phase"] =
        ret1w >= 0 && ret1m >= 0 ? "Leading"   :
        ret1w >= 0 && ret1m <  0 ? "Improving" :
        ret1w <  0 && ret1m >= 0 ? "Weakening" : "Lagging";

      return { sector, emoji, ret1w, ret1m, ret3m, momentum, phase, stockCount: valid.length } satisfies SectorEntry;
    })
  );

  const data = results
    .filter((r): r is SectorEntry => r !== null)
    .sort((a, b) => b.momentum - a.momentum);

  sectorRotCache = { data, expiresAt: Date.now() + SECTOR_ROT_TTL };
  res.json({ sectors: data, cached: false, asOf: new Date().toISOString() });
});

export default router;
