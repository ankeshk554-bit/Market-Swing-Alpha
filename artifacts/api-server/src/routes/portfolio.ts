import { Router } from "express";
import { db, portfolioPositionsTable, portfolioTransactionsTable, portfolioSnapshotsTable, portfolioSettingsTable, signalsTable, stocksTable } from "@workspace/db";
import { eq, desc, inArray, and } from "drizzle-orm";
import {
  ensurePortfolioExists, getPortfolioSummary,
  resetPortfolio, checkAndExitPositions, autoEnterPositions,
} from "../lib/portfolioEngine.js";

const router = Router();

// GET /api/portfolio/summary
router.get("/portfolio/summary", async (_req, res) => {
  const data = await getPortfolioSummary();
  res.json(data);
});

// GET /api/portfolio/history
router.get("/portfolio/history", async (_req, res) => {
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
