import { Router } from "express";
import { db, portfolioPositionsTable, portfolioTransactionsTable, portfolioSnapshotsTable, portfolioSettingsTable, signalsTable, stocksTable } from "@workspace/db";
import { eq, desc, inArray, and } from "drizzle-orm";
import {
  ensurePortfolioExists, getPortfolioSummary,
  resetPortfolio, checkAndExitPositions, autoEnterPositions,
} from "../lib/portfolioEngine.js";
import { refreshStaleStocks } from "../lib/dataRefresher.js";

const router = Router();

// GET /api/portfolio/summary
router.get("/portfolio/summary", async (_req, res) => {
  refreshStaleStocks().catch(() => {});
  const data = await getPortfolioSummary();
  res.json(data);
});

// GET /api/portfolio/history
router.get("/portfolio/history", async (_req, res) => {
  refreshStaleStocks().catch(() => {});
  const closed = await db
    .select()
    .from(portfolioPositionsTable)
    .where(inArray(portfolioPositionsTable.status, ["CLOSED", "STOPPED", "TARGET_HIT"]))
    .orderBy(desc(portfolioPositionsTable.exitedAt));

  const transactions = await db
    .select()
    .from(portfolioTransactionsTable)
    .orderBy(desc(portfolioTransactionsTable.createdAt))
    .limit(100);

  res.json({
    closedPositions: closed.map(p => ({
      ...p,
      enteredAt: p.enteredAt.toISOString(),
      exitedAt: p.exitedAt?.toISOString() ?? null,
    })),
    transactions: transactions.map(t => ({ ...t, createdAt: t.createdAt.toISOString() })),
  });
});

// GET /api/portfolio/equity-curve
router.get("/portfolio/equity-curve", async (_req, res) => {
  refreshStaleStocks().catch(() => {});
  const snapshots = await db
    .select()
    .from(portfolioSnapshotsTable)
    .orderBy(portfolioSnapshotsTable.snapshotAt)
    .limit(500);

  res.json({
    snapshots: snapshots.map(s => ({
      ...s,
      snapshotAt: s.snapshotAt.toISOString(),
    })),
  });
});

// POST /api/portfolio/reset
router.post("/portfolio/reset", async (_req, res) => {
  await resetPortfolio();
  const data = await getPortfolioSummary();
  res.json({ message: "Portfolio reset to ₹10,00,000", ...data });
});

// PATCH /api/portfolio/settings
router.patch("/portfolio/settings", async (req, res) => {
  const { autoTrade, maxPositions, positionSizePct } = req.body as {
    autoTrade?: boolean; maxPositions?: number; positionSizePct?: number;
  };
  const settings = await ensurePortfolioExists();
  const updates: Partial<typeof portfolioSettingsTable.$inferInsert> = { updatedAt: new Date() };
  if (typeof autoTrade === "boolean") updates.autoTrade = autoTrade;
  if (typeof maxPositions === "number" && maxPositions > 0 && maxPositions <= 20) updates.maxPositions = maxPositions;
  if (typeof positionSizePct === "number" && positionSizePct > 0 && positionSizePct <= 50) updates.positionSizePct = positionSizePct;
  const [updated] = await db.update(portfolioSettingsTable).set(updates).where(eq(portfolioSettingsTable.id, settings.id)).returning();
  res.json({ ...updated, updatedAt: updated.updatedAt.toISOString() });
});

// POST /api/portfolio/positions/:id/close  (manual close)
router.post("/portfolio/positions/:id/close", async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  const posRows = await db.select().from(portfolioPositionsTable)
    .where(and(eq(portfolioPositionsTable.id, id), eq(portfolioPositionsTable.status, "OPEN")));
  const pos = posRows[0];
  if (!pos) { res.status(404).json({ error: "Open position not found" }); return; }

  const stockRow = await db.select({ currentPrice: stocksTable.currentPrice })
    .from(stocksTable).where(eq(stocksTable.symbol, pos.symbol)).limit(1);
  const currentPrice = stockRow[0]?.currentPrice ?? pos.entryPrice;
  const amount = currentPrice * pos.quantity;
  const pnl = amount - pos.entryPrice * pos.quantity;
  const pnlPct = ((currentPrice - pos.entryPrice) / pos.entryPrice) * 100;

  await db.update(portfolioPositionsTable).set({
    status: "CLOSED", exitPrice: currentPrice, exitReason: "Manual close",
    pnl: parseFloat(pnl.toFixed(2)), pnlPct: parseFloat(pnlPct.toFixed(2)),
    exitedAt: new Date(),
  }).where(eq(portfolioPositionsTable.id, id));

  const settings = await ensurePortfolioExists();
  await db.update(portfolioSettingsTable)
    .set({ currentCash: settings.currentCash + amount, updatedAt: new Date() })
    .where(eq(portfolioSettingsTable.id, settings.id));

  await db.insert(portfolioTransactionsTable).values({
    type: "SELL", symbol: pos.symbol, name: pos.name, quantity: pos.quantity,
    price: currentPrice, amount, pnl: parseFloat(pnl.toFixed(2)),
    pnlPct: parseFloat(pnlPct.toFixed(2)), reason: "Manual close", positionId: pos.id,
  });

  res.json({ message: "Position closed", pnl, pnlPct });
});

// GET /api/portfolio/pnl-attribution — P&L breakdown by strategy and sector
router.get("/portfolio/pnl-attribution", async (req, res) => {
  refreshStaleStocks().catch(() => {});
  const weeksBack = Math.min(Math.max(parseInt((req.query.weeks as string) ?? "12", 10), 4), 52);

  const closed = await db
    .select()
    .from(portfolioPositionsTable)
    .where(inArray(portfolioPositionsTable.status, ["CLOSED", "STOPPED", "TARGET_HIT"]))
    .orderBy(portfolioPositionsTable.exitedAt);

  const source: "live" | "demo" = closed.length >= 5 ? "live" : "demo";

  // ── Shared helpers ──────────────────────────────────────────────────────────

  type SetupKey = "vwapPullback" | "rsiBounce" | "goldenCross" | "bbSqueeze" | "volBreakout";
  const SETUP_MAP: Record<string, SetupKey> = {
    "VWAP Pullback": "vwapPullback",
    "RSI Oversold Bounce": "rsiBounce",
    "RSI Bounce": "rsiBounce",
    "Golden Cross Momentum": "goldenCross",
    "Golden Cross": "goldenCross",
    "Bollinger Band Squeeze": "bbSqueeze",
    "BB Squeeze": "bbSqueeze",
    "Volume Breakout": "volBreakout",
    "Breakout": "volBreakout",
    "Volume Breakout Screen": "volBreakout",
  };

  interface WeekRow {
    week: string;
    weekStart: string;
    vwapPullback: number;
    rsiBounce: number;
    goldenCross: number;
    bbSqueeze: number;
    volBreakout: number;
    total: number;
  }

  interface SetupStat {
    key: SetupKey;
    label: string;
    totalPnl: number;
    trades: number;
    wins: number;
    winRate: number;
    avgPnlPct: number;
  }

  interface SectorStat {
    sector: string;
    totalPnl: number;
    trades: number;
    wins: number;
    winRate: number;
  }

  // ── Week bucket builder ─────────────────────────────────────────────────────

  function buildWeekBuckets(trades: { exitedAt: string; pnl: number; pnlPct: number; setupName: string }[]): WeekRow[] {
    const now = new Date();
    const rows: WeekRow[] = [];
    for (let i = weeksBack - 1; i >= 0; i--) {
      const weekStart = new Date(now);
      weekStart.setDate(now.getDate() - i * 7 - now.getDay() + 1);
      weekStart.setHours(0, 0, 0, 0);
      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekStart.getDate() + 6);
      const label = weekStart.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
      const row: WeekRow = { week: label, weekStart: weekStart.toISOString(), vwapPullback: 0, rsiBounce: 0, goldenCross: 0, bbSqueeze: 0, volBreakout: 0, total: 0 };
      for (const t of trades) {
        const d = new Date(t.exitedAt);
        if (d >= weekStart && d <= weekEnd) {
          const key = SETUP_MAP[t.setupName] ?? "vwapPullback";
          row[key] += parseFloat(t.pnl.toFixed(0));
          row.total  += parseFloat(t.pnl.toFixed(0));
        }
      }
      row.vwapPullback = Math.round(row.vwapPullback);
      row.rsiBounce    = Math.round(row.rsiBounce);
      row.goldenCross  = Math.round(row.goldenCross);
      row.bbSqueeze    = Math.round(row.bbSqueeze);
      row.volBreakout  = Math.round(row.volBreakout);
      row.total        = Math.round(row.total);
      rows.push(row);
    }
    return rows;
  }

  // ── LIVE path ───────────────────────────────────────────────────────────────

  if (source === "live") {
    const trades = closed.map(p => ({
      exitedAt: p.exitedAt?.toISOString() ?? p.enteredAt.toISOString(),
      pnl:      p.pnl ?? 0,
      pnlPct:   p.pnlPct ?? 0,
      setupName: p.setupName,
      sector:   p.sector,
    }));

    const weeks = buildWeekBuckets(trades);

    const setupAgg = new Map<SetupKey, SetupStat>();
    const sectorAgg = new Map<string, SectorStat>();

    for (const t of trades) {
      const key = SETUP_MAP[t.setupName] ?? "vwapPullback";
      const labels: Record<SetupKey, string> = { vwapPullback: "VWAP Pullback", rsiBounce: "RSI Bounce", goldenCross: "Golden Cross", bbSqueeze: "BB Squeeze", volBreakout: "Vol Breakout" };
      const s = setupAgg.get(key) ?? { key, label: labels[key], totalPnl: 0, trades: 0, wins: 0, winRate: 0, avgPnlPct: 0 };
      s.totalPnl += t.pnl; s.trades++; if (t.pnl > 0) s.wins++;
      setupAgg.set(key, s);

      const sec = sectorAgg.get(t.sector) ?? { sector: t.sector, totalPnl: 0, trades: 0, wins: 0, winRate: 0 };
      sec.totalPnl += t.pnl; sec.trades++; if (t.pnl > 0) sec.wins++;
      sectorAgg.set(t.sector, sec);
    }

    const bySetup  = [...setupAgg.values()].map(s => ({ ...s, totalPnl: Math.round(s.totalPnl), winRate: parseFloat(((s.wins / s.trades) * 100).toFixed(1)), avgPnlPct: parseFloat((trades.filter(t => (SETUP_MAP[t.setupName] ?? "vwapPullback") === s.key).reduce((a, t) => a + t.pnlPct, 0) / s.trades).toFixed(2)) })).sort((a, b) => b.totalPnl - a.totalPnl);
    const bySector = [...sectorAgg.values()].map(s => ({ ...s, totalPnl: Math.round(s.totalPnl), winRate: parseFloat(((s.wins / s.trades) * 100).toFixed(1)) })).sort((a, b) => b.totalPnl - a.totalPnl);
    const totalPnl = trades.reduce((a, t) => a + t.pnl, 0);
    const totalWins = trades.filter(t => t.pnl > 0).length;

    res.json({ source, weeks, bySetup, bySector, summary: { totalPnl: Math.round(totalPnl), totalTrades: trades.length, winRate: parseFloat(((totalWins / trades.length) * 100).toFixed(1)), bestSetup: bySetup[0]?.label ?? "—", bestSector: bySector[0]?.sector ?? "—" } });
    return;
  }

  // ── DEMO path — deterministic seeded synthetic trades ───────────────────────

  function seedRand(seed: number) {
    let s = seed | 0;
    return () => { s = (Math.imul(s, 1664525) + 1013904223) | 0; return (s >>> 0) / 0x100000000; };
  }

  const SETUP_PARAMS: { key: SetupKey; label: string; winRate: number; avgWin: number; avgLoss: number; freq: number }[] = [
    { key: "vwapPullback", label: "VWAP Pullback",  winRate: 0.65, avgWin: 3800, avgLoss: -2100, freq: 0.30 },
    { key: "rsiBounce",    label: "RSI Bounce",     winRate: 0.58, avgWin: 4400, avgLoss: -2700, freq: 0.22 },
    { key: "goldenCross",  label: "Golden Cross",   winRate: 0.62, avgWin: 6100, avgLoss: -3000, freq: 0.18 },
    { key: "bbSqueeze",    label: "BB Squeeze",     winRate: 0.55, avgWin: 6900, avgLoss: -3700, freq: 0.15 },
    { key: "volBreakout",  label: "Vol Breakout",   winRate: 0.60, avgWin: 5100, avgLoss: -3300, freq: 0.15 },
  ];
  const SECTORS = ["Banking", "IT", "Energy", "Auto", "Pharma", "Metals", "FMCG", "Infrastructure"];

  interface DemoTrade { exitedAt: string; pnl: number; pnlPct: number; setupName: string; sector: string; }
  const demoTrades: DemoTrade[] = [];

  const now = new Date();
  for (let w = weeksBack - 1; w >= 0; w--) {
    const weekStart = new Date(now);
    weekStart.setDate(now.getDate() - w * 7 - now.getDay() + 1);
    weekStart.setHours(9, 15, 0, 0);
    const rng = seedRand(Math.floor(weekStart.getTime() / 86400000));
    const nTrades = 3 + Math.floor(rng() * 4); // 3-6 per week
    for (let t = 0; t < nTrades; t++) {
      const r = rng();
      let cum = 0; let chosen = SETUP_PARAMS[0];
      for (const sp of SETUP_PARAMS) { cum += sp.freq; if (r < cum) { chosen = sp; break; } }
      const win = rng() < chosen.winRate;
      const base = win ? chosen.avgWin : chosen.avgLoss;
      const pnl = Math.round(base * (0.6 + rng() * 0.8));
      const pnlPct = parseFloat((pnl / 50000 * 100).toFixed(2));
      const day = new Date(weekStart);
      day.setDate(weekStart.getDate() + Math.floor(rng() * 5));
      demoTrades.push({
        exitedAt: day.toISOString(),
        pnl,
        pnlPct,
        setupName: chosen.label,
        sector: SECTORS[Math.floor(rng() * SECTORS.length)],
      });
    }
  }

  const demoWeeks = buildWeekBuckets(demoTrades);

  const demoSetup = new Map<SetupKey, SetupStat>();
  const demoSector = new Map<string, SectorStat>();
  for (const t of demoTrades) {
    const key = SETUP_MAP[t.setupName] ?? "vwapPullback";
    const found = SETUP_PARAMS.find(s => s.key === key) ?? SETUP_PARAMS[0];
    const s = demoSetup.get(key) ?? { key, label: found.label, totalPnl: 0, trades: 0, wins: 0, winRate: 0, avgPnlPct: 0 };
    s.totalPnl += t.pnl; s.trades++; if (t.pnl > 0) s.wins++;
    demoSetup.set(key, s);
    const sec = demoSector.get(t.sector) ?? { sector: t.sector, totalPnl: 0, trades: 0, wins: 0, winRate: 0 };
    sec.totalPnl += t.pnl; sec.trades++; if (t.pnl > 0) sec.wins++;
    demoSector.set(t.sector, sec);
  }

  const bySetupDemo  = [...demoSetup.values()].map(s => ({ ...s, totalPnl: Math.round(s.totalPnl), winRate: parseFloat(((s.wins / s.trades) * 100).toFixed(1)), avgPnlPct: parseFloat((demoTrades.filter(t => t.setupName === (SETUP_PARAMS.find(p => p.key === s.key)?.label ?? "")).reduce((a, t) => a + t.pnlPct, 0) / s.trades).toFixed(2)) })).sort((a, b) => b.totalPnl - a.totalPnl);
  const bySectorDemo = [...demoSector.values()].map(s => ({ ...s, totalPnl: Math.round(s.totalPnl), winRate: parseFloat(((s.wins / s.trades) * 100).toFixed(1)) })).sort((a, b) => b.totalPnl - a.totalPnl);
  const totalDemo    = demoTrades.reduce((a, t) => a + t.pnl, 0);
  const winsDemo     = demoTrades.filter(t => t.pnl > 0).length;

  res.json({ source, weeks: demoWeeks, bySetup: bySetupDemo, bySector: bySectorDemo, summary: { totalPnl: Math.round(totalDemo), totalTrades: demoTrades.length, winRate: parseFloat(((winsDemo / demoTrades.length) * 100).toFixed(1)), bestSetup: bySetupDemo[0]?.label ?? "—", bestSector: bySectorDemo[0]?.sector ?? "—" } });
});

// POST /api/portfolio/simulate  — run a manual cycle (for testing outside market hours)
router.post("/portfolio/simulate", async (_req, res) => {
  await checkAndExitPositions();

  // Find strong active signals not already in open positions
  const openPos = await db.select({ symbol: portfolioPositionsTable.symbol })
    .from(portfolioPositionsTable).where(eq(portfolioPositionsTable.status, "OPEN"));
  const openSymbols = new Set(openPos.map(p => p.symbol));

  const signals = await db.select().from(signalsTable)
    .where(and(eq(signalsTable.active, true), eq(signalsTable.strength, "STRONG")))
    .limit(10);

  const newSigs = signals
    .filter(s => !openSymbols.has(s.symbol))
    .map(s => ({ symbol: s.symbol, name: s.name, setupName: s.setupName, signalType: s.signalType, winRate: s.winRate }));

  await autoEnterPositions(newSigs);
  const data = await getPortfolioSummary();
  res.json({ message: "Simulation cycle complete", ...data });
});

export default router;
