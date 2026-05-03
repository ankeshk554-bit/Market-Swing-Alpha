import { db, stocksTable, signalsTable, priceAlertsTable } from "@workspace/db";
import { autoEnterPositions, checkAndExitPositions } from "./portfolioEngine.js";
import { eq, and } from "drizzle-orm";
import { STOCK_UNIVERSE } from "./stockUniverse.js";
import { refreshStockData } from "./dataRefresher.js";
import { broadcastEvent } from "./sseManager.js";
import { logger } from "./logger.js";
import { startAutoTradeScheduler, resetDailyTradeCounts } from "./autoTradeEngine.js";
import { runVWAPScan } from "../routes/screener.js";
import { checkWatchlistPullbacks } from "./watchlistAlertEngine.js";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function nowIST(): Date {
  return new Date(Date.now() + IST_OFFSET_MS);
}

export function isMarketOpen(): boolean {
  const ist = nowIST();
  const day = ist.getUTCDay(); // 0=Sun, 6=Sat
  if (day === 0 || day === 6) return false;
  const hours = ist.getUTCHours();
  const minutes = ist.getUTCMinutes();
  const totalMins = hours * 60 + minutes;
  const openMins = 9 * 60 + 15;   // 9:15 IST
  const closeMins = 15 * 60 + 30; // 15:30 IST
  return totalMins >= openMins && totalMins < closeMins;
}

export function getMarketStatus(): {
  isOpen: boolean;
  nextEvent: string;
  istTime: string;
} {
  const ist = nowIST();
  const isOpen = isMarketOpen();
  const hh = String(ist.getUTCHours()).padStart(2, "0");
  const mm = String(ist.getUTCMinutes()).padStart(2, "0");
  const istTime = `${hh}:${mm} IST`;

  const day = ist.getUTCDay();
  const totalMins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const openMins = 9 * 60 + 15;
  const closeMins = 15 * 60 + 30;

  let nextEvent: string;
  if (day === 0 || day === 6) {
    nextEvent = "Opens Monday 9:15 IST";
  } else if (totalMins < openMins) {
    const diff = openMins - totalMins;
    nextEvent = `Opens in ${Math.floor(diff / 60)}h ${diff % 60}m`;
  } else if (totalMins < closeMins) {
    const diff = closeMins - totalMins;
    nextEvent = `Closes in ${Math.floor(diff / 60)}h ${diff % 60}m`;
  } else {
    nextEvent = "Opens tomorrow 9:15 IST";
  }

  return { isOpen, nextEvent, istTime };
}

let schedulerInterval: ReturnType<typeof setInterval> | null = null;
let heartbeatInterval: ReturnType<typeof setInterval> | null = null;
let wasMarketOpen = false;
let lastRefreshAt: Date | null = null;
let lastDailyResetDate: string | null = null;

async function runRefreshCycle(): Promise<void> {
  if (!isMarketOpen()) {
    logger.info("Scheduler: market closed, skipping refresh");
    return;
  }

  logger.info({ symbols: STOCK_UNIVERSE.length }, "Scheduler: starting full universe refresh");

  const previousSignalIds = new Set<string>();
  const existingSignals = await db
    .select({ symbol: signalsTable.symbol, setupName: signalsTable.setupName })
    .from(signalsTable)
    .where(eq(signalsTable.active, true));
  for (const s of existingSignals) {
    previousSignalIds.add(`${s.symbol}:${s.setupName}`);
  }

  let refreshed = 0;
  const newSignals: Array<{ symbol: string; name: string; setupName: string; signalType: string; winRate: number | null }> = [];

  for (const stock of STOCK_UNIVERSE) {
    try {
      await refreshStockData(stock.symbol);
      refreshed++;

      const stockRow = await db
        .select({ symbol: stocksTable.symbol, name: stocksTable.name, signalType: stocksTable.signalType, setupName: stocksTable.setupName, winRate: stocksTable.winRate })
        .from(stocksTable)
        .where(eq(stocksTable.symbol, stock.symbol))
        .limit(1);

      if (stockRow[0]?.signalType && stockRow[0]?.setupName) {
        const key = `${stockRow[0].symbol}:${stockRow[0].setupName}`;
        if (!previousSignalIds.has(key)) {
          newSignals.push({
            symbol: stockRow[0].symbol,
            name: stockRow[0].name,
            setupName: stockRow[0].setupName,
            signalType: stockRow[0].signalType,
            winRate: stockRow[0].winRate ?? null,
          });
        }
      }
    } catch (err) {
      logger.error({ symbol: stock.symbol, err }, "Scheduler: failed to refresh stock");
    }
    // Small delay to avoid rate limiting
    await new Promise(r => setTimeout(r, 200));
  }

  lastRefreshAt = new Date();

  // Check price alerts against refreshed prices
  await checkPriceAlerts();

  // Portfolio: exit positions that hit target/stop, then enter new ones
  await checkAndExitPositions();
  if (newSignals.length > 0) {
    await autoEnterPositions(newSignals);
  }

  broadcastEvent({
    type: "refresh_complete",
    data: {
      refreshedCount: refreshed,
      newSignalCount: newSignals.length,
      newSignals,
      timestamp: lastRefreshAt.toISOString(),
    },
  });

  for (const sig of newSignals) {
    broadcastEvent({
      type: "signal",
      data: {
        symbol: sig.symbol,
        name: sig.name,
        setupName: sig.setupName,
        signalType: sig.signalType,
        winRate: sig.winRate,
        timestamp: new Date().toISOString(),
      },
    });
  }

  logger.info({ refreshed, newSignals: newSignals.length }, "Scheduler: refresh cycle complete");
}

async function checkPriceAlerts(): Promise<void> {
  try {
    const activeAlerts = await db
      .select()
      .from(priceAlertsTable)
      .where(and(eq(priceAlertsTable.active, true), eq(priceAlertsTable.triggered, false)));

    if (activeAlerts.length === 0) return;

    for (const alert of activeAlerts) {
      const stockRow = await db
        .select({ currentPrice: stocksTable.currentPrice })
        .from(stocksTable)
        .where(eq(stocksTable.symbol, alert.symbol))
        .limit(1);

      const currentPrice = stockRow[0]?.currentPrice;
      if (!currentPrice) continue;

      const triggered =
        (alert.condition === "ABOVE" && currentPrice >= alert.targetPrice) ||
        (alert.condition === "BELOW" && currentPrice <= alert.targetPrice);

      if (triggered) {
        await db
          .update(priceAlertsTable)
          .set({ triggered: true, triggeredAt: new Date(), triggeredPrice: currentPrice })
          .where(eq(priceAlertsTable.id, alert.id));

        const dir = alert.condition === "ABOVE" ? "📈" : "📉";
        broadcastEvent({
          type: "signal",
          data: {
            symbol: alert.symbol,
            name: alert.name,
            setupName: `Price Alert: ${alert.condition === "ABOVE" ? "Crossed Above" : "Fell Below"} ₹${alert.targetPrice}`,
            signalType: alert.condition === "ABOVE" ? "BULLISH" : "BEARISH",
            winRate: null,
            isAlert: true,
            alertId: alert.id,
            targetPrice: alert.targetPrice,
            currentPrice,
            timestamp: new Date().toISOString(),
            title: `${dir} ${alert.symbol} alert triggered`,
            body: `${alert.name} hit ₹${currentPrice.toFixed(2)} (target: ₹${alert.targetPrice})`,
          },
        });

        logger.info({ symbol: alert.symbol, targetPrice: alert.targetPrice, currentPrice }, "Price alert triggered");
      }
    }
  } catch (err) {
    logger.error({ err }, "Scheduler: error checking price alerts");
  }
}

export function startScheduler(): void {
  if (schedulerInterval) return;

  logger.info("Scheduler: starting (30-min market-hours refresh)");

  wasMarketOpen = isMarketOpen();

  // Auto-trade scheduler: runs every 5 minutes during market hours
  startAutoTradeScheduler(async () => {
    const scan = await runVWAPScan();
    // Also check watchlist for pullback alerts (fires SSE to connected clients)
    await checkWatchlistPullbacks(scan).catch(() => {});
    return scan.map(e => ({
      symbol: e.symbol,
      score: e.score,
      aboveVwap: e.aboveVwap,
      mtfAlignment: e.mtfAlignment,
      isPullback: e.isPullback,
      orderFlowBias: e.orderFlowBias,
      distancePct: e.distancePct,
    }));
  });

  // Main refresh every 30 minutes
  schedulerInterval = setInterval(async () => {
    const nowOpen = isMarketOpen();
    const nowIST = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    const todayStr = nowIST.toISOString().split("T")[0];

    // Reset daily trade counts once per day at market open
    if (nowOpen && lastDailyResetDate !== todayStr) {
      lastDailyResetDate = todayStr;
      await resetDailyTradeCounts();
    }

    if (!wasMarketOpen && nowOpen) {
      broadcastEvent({ type: "market_open", data: { timestamp: new Date().toISOString() } });
    }
    if (wasMarketOpen && !nowOpen) {
      broadcastEvent({ type: "market_close", data: { timestamp: new Date().toISOString() } });
    }
    wasMarketOpen = nowOpen;

    await runRefreshCycle();
  }, 30 * 60 * 1000);

  // Heartbeat every 30 seconds so clients know the stream is alive
  heartbeatInterval = setInterval(() => {
    const status = getMarketStatus();
    broadcastEvent({
      type: "heartbeat",
      data: {
        ...status,
        lastRefreshAt: lastRefreshAt?.toISOString() ?? null,
        timestamp: new Date().toISOString(),
      },
    });
  }, 30 * 1000);
}

export function stopScheduler(): void {
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }
  if (heartbeatInterval) {
    clearInterval(heartbeatInterval);
    heartbeatInterval = null;
  }
}

export function getLastRefreshAt(): Date | null {
  return lastRefreshAt;
}
