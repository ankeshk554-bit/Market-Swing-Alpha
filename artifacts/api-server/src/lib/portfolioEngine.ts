import {
  db, portfolioSettingsTable, portfolioPositionsTable,
  portfolioTransactionsTable, portfolioSnapshotsTable,
  signalsTable, stocksTable,
} from "@workspace/db";
import { eq, and, inArray } from "drizzle-orm";
import { broadcastEvent } from "./sseManager.js";
import { logger } from "./logger.js";

const STARTING_CAPITAL = 1_000_000; // ₹10 lakh

export async function ensurePortfolioExists(): Promise<typeof portfolioSettingsTable.$inferSelect> {
  const rows = await db.select().from(portfolioSettingsTable).limit(1);
  if (rows.length > 0) return rows[0];

  const [settings] = await db.insert(portfolioSettingsTable).values({
    startingCapital: STARTING_CAPITAL,
    currentCash: STARTING_CAPITAL,
    autoTrade: true,
    maxPositions: 8,
    positionSizePct: 10,
  }).returning();
  return settings;
}

export async function getPortfolioSummary() {
  const settings = await ensurePortfolioExists();

  const openPositions = await db
    .select()
    .from(portfolioPositionsTable)
    .where(eq(portfolioPositionsTable.status, "OPEN"));

  // Enrich with current prices
  let investedValue = 0;
  let unrealisedPnl = 0;
  const enriched = await Promise.all(openPositions.map(async pos => {
    const stockRow = await db.select({ currentPrice: stocksTable.currentPrice })
      .from(stocksTable).where(eq(stocksTable.symbol, pos.symbol)).limit(1);
    const currentPrice = stockRow[0]?.currentPrice ?? pos.entryPrice;
    const currentValue = currentPrice * pos.quantity;
    const costBasis = pos.entryPrice * pos.quantity;
    const pnl = currentValue - costBasis;
    const pnlPct = ((currentPrice - pos.entryPrice) / pos.entryPrice) * 100;
    investedValue += currentValue;
    unrealisedPnl += pnl;
    return { ...pos, currentPrice, currentValue, unrealisedPnl: pnl, unrealisedPnlPct: parseFloat(pnlPct.toFixed(2)), enteredAt: pos.enteredAt.toISOString(), exitedAt: null };
  }));

  const totalValue = settings.currentCash + investedValue;
  const totalPnl = totalValue - settings.startingCapital;
  const totalPnlPct = (totalPnl / settings.startingCapital) * 100;

  // Closed positions for realised P&L
  const closedPositions = await db
    .select()
    .from(portfolioPositionsTable)
    .where(inArray(portfolioPositionsTable.status, ["CLOSED", "STOPPED", "TARGET_HIT"]));

  const realisedPnl = closedPositions.reduce((sum, p) => sum + (p.pnl ?? 0), 0);
  const wins = closedPositions.filter(p => (p.pnl ?? 0) > 0);
  const winRate = closedPositions.length > 0 ? (wins.length / closedPositions.length) * 100 : 0;

  return {
    settings: { ...settings, updatedAt: settings.updatedAt.toISOString() },
    openPositions: enriched,
    summary: {
      totalValue: parseFloat(totalValue.toFixed(2)),
      cash: parseFloat(settings.currentCash.toFixed(2)),
      investedValue: parseFloat(investedValue.toFixed(2)),
      unrealisedPnl: parseFloat(unrealisedPnl.toFixed(2)),
      realisedPnl: parseFloat(realisedPnl.toFixed(2)),
      totalPnl: parseFloat(totalPnl.toFixed(2)),
      totalPnlPct: parseFloat(totalPnlPct.toFixed(2)),
      openPositionCount: openPositions.length,
      closedPositionCount: closedPositions.length,
      winRate: parseFloat(winRate.toFixed(1)),
      startingCapital: settings.startingCapital,
    },
  };
}

export async function autoEnterPositions(
  newSignals: Array<{ symbol: string; name: string; setupName: string; signalType: string; winRate: number | null }>
): Promise<void> {
  const settings = await ensurePortfolioExists();
  if (!settings.autoTrade) return;

  const openPositions = await db
    .select({ symbol: portfolioPositionsTable.symbol })
    .from(portfolioPositionsTable)
    .where(eq(portfolioPositionsTable.status, "OPEN"));

  if (openPositions.length >= settings.maxPositions) return;

  const openSymbols = new Set(openPositions.map(p => p.symbol));

  for (const sig of newSignals) {
    if (openSymbols.has(sig.symbol)) continue;
    if (openPositions.length + openSymbols.size >= settings.maxPositions) break;

    // Fetch signal details from DB
    const signalRows = await db.select().from(signalsTable)
      .where(and(eq(signalsTable.symbol, sig.symbol), eq(signalsTable.active, true)))
      .limit(1);
    const signal = signalRows[0];
    if (!signal) continue;

    // Calculate position size
    const positionBudget = settings.currentCash * (settings.positionSizePct / 100);
    if (positionBudget < signal.currentPrice) continue; // can't even afford 1 share

    const quantity = Math.floor(positionBudget / signal.currentPrice);
    const amount = quantity * signal.currentPrice;

    if (amount > settings.currentCash) continue;

    // Enter position
    const [position] = await db.insert(portfolioPositionsTable).values({
      symbol: signal.symbol,
      name: signal.name,
      sector: signal.sector,
      signalId: signal.id,
      setupName: signal.setupName,
      signalType: signal.signalType,
      entryPrice: signal.currentPrice,
      quantity,
      targetPrice: signal.targetPrice,
      stopLoss: signal.stopLoss,
      status: "OPEN",
    }).returning();

    // Deduct cash
    await db.update(portfolioSettingsTable)
      .set({ currentCash: settings.currentCash - amount, updatedAt: new Date() })
      .where(eq(portfolioSettingsTable.id, settings.id));
    settings.currentCash -= amount;

    // Record transaction
    await db.insert(portfolioTransactionsTable).values({
      type: "BUY",
      symbol: signal.symbol,
      name: signal.name,
      quantity,
      price: signal.currentPrice,
      amount,
      reason: `Auto-entered on ${signal.setupName} signal`,
      positionId: position.id,
    });

    openSymbols.add(sig.symbol);
    logger.info({ symbol: sig.symbol, quantity, amount, setup: signal.setupName }, "Portfolio: auto-entered position");

    // Broadcast portfolio update
    broadcastEvent({
      type: "signal",
      data: {
        symbol: signal.symbol,
        name: signal.name,
        setupName: `Portfolio: Bought ${quantity} shares @ ₹${signal.currentPrice.toFixed(2)}`,
        signalType: signal.signalType,
        winRate: signal.winRate,
        isPortfolioTrade: true,
        timestamp: new Date().toISOString(),
      },
    });
  }

  // Take equity snapshot
  await takeSnapshot();
}

export async function checkAndExitPositions(): Promise<void> {
  const settings = await ensurePortfolioExists();

  const openPositions = await db
    .select()
    .from(portfolioPositionsTable)
    .where(eq(portfolioPositionsTable.status, "OPEN"));

  if (openPositions.length === 0) return;

  for (const pos of openPositions) {
    const stockRow = await db
      .select({ currentPrice: stocksTable.currentPrice })
      .from(stocksTable)
      .where(eq(stocksTable.symbol, pos.symbol))
      .limit(1);

    const currentPrice = stockRow[0]?.currentPrice;
    if (!currentPrice) continue;

    let shouldExit = false;
    let exitReason = "";
    let exitStatus: "CLOSED" | "STOPPED" | "TARGET_HIT" = "CLOSED";

    // Target hit
    if (pos.signalType === "BULLISH" && currentPrice >= pos.targetPrice) {
      shouldExit = true; exitReason = "Target price reached"; exitStatus = "TARGET_HIT";
    } else if (pos.signalType === "BEARISH" && currentPrice <= pos.targetPrice) {
      shouldExit = true; exitReason = "Target price reached"; exitStatus = "TARGET_HIT";
    }
    // Stop loss hit
    else if (pos.signalType === "BULLISH" && currentPrice <= pos.stopLoss) {
      shouldExit = true; exitReason = "Stop loss triggered"; exitStatus = "STOPPED";
    } else if (pos.signalType === "BEARISH" && currentPrice >= pos.stopLoss) {
      shouldExit = true; exitReason = "Stop loss triggered"; exitStatus = "STOPPED";
    }

    if (!shouldExit) continue;

    const amount = currentPrice * pos.quantity;
    const pnl = amount - pos.entryPrice * pos.quantity;
    const pnlPct = ((currentPrice - pos.entryPrice) / pos.entryPrice) * 100;

    // Close position
    await db.update(portfolioPositionsTable).set({
      status: exitStatus,
      exitPrice: currentPrice,
      exitReason,
      pnl: parseFloat(pnl.toFixed(2)),
      pnlPct: parseFloat(pnlPct.toFixed(2)),
      exitedAt: new Date(),
    }).where(eq(portfolioPositionsTable.id, pos.id));

    // Return cash
    const newCash = settings.currentCash + amount;
    await db.update(portfolioSettingsTable)
      .set({ currentCash: newCash, updatedAt: new Date() })
      .where(eq(portfolioSettingsTable.id, settings.id));
    settings.currentCash = newCash;

    // Record transaction
    await db.insert(portfolioTransactionsTable).values({
      type: "SELL",
      symbol: pos.symbol,
      name: pos.name,
      quantity: pos.quantity,
      price: currentPrice,
      amount,
      pnl: parseFloat(pnl.toFixed(2)),
      pnlPct: parseFloat(pnlPct.toFixed(2)),
      reason: exitReason,
      positionId: pos.id,
    });

    const icon = pnl >= 0 ? "✅" : "❌";
    broadcastEvent({
      type: "signal",
      data: {
        symbol: pos.symbol,
        name: pos.name,
        setupName: `${icon} ${exitReason} — ${pnl >= 0 ? "+" : ""}₹${Math.abs(pnl).toFixed(0)} (${pnlPct >= 0 ? "+" : ""}${pnlPct.toFixed(1)}%)`,
        signalType: pnl >= 0 ? "BULLISH" : "BEARISH",
        isPortfolioTrade: true,
        timestamp: new Date().toISOString(),
      },
    });

    logger.info({ symbol: pos.symbol, exitStatus, pnl, pnlPct }, "Portfolio: position exited");
  }

  await takeSnapshot();
}

export async function resetPortfolio(): Promise<void> {
  await db.delete(portfolioPositionsTable);
  await db.delete(portfolioTransactionsTable);
  await db.delete(portfolioSnapshotsTable);
  await db.update(portfolioSettingsTable).set({
    currentCash: STARTING_CAPITAL,
    updatedAt: new Date(),
  });
  await takeSnapshot();
  logger.info("Portfolio reset to ₹10 lakh");
}

async function takeSnapshot(): Promise<void> {
  try {
    const { summary } = await getPortfolioSummary();
    await db.insert(portfolioSnapshotsTable).values({
      totalValue: summary.totalValue,
      cash: summary.cash,
      investedValue: summary.investedValue,
      pnl: summary.totalPnl,
      pnlPct: summary.totalPnlPct,
    });
  } catch { /* ignore snapshot errors */ }
}
