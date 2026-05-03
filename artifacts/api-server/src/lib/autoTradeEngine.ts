/**
 * Auto-Trade Engine
 *
 * Evaluates enabled auto-trade rules against the current VWAP scan and
 * triggers orders / alerts when all conditions are satisfied.
 *
 * Deliberately separated from routes/autotrade.ts to avoid circular imports
 * when the scheduler imports this.
 */

import { db, autoTradeRulesTable, autoTradeLogsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { getShoonyaStatus, getFunds, placeOrder } from "./shoonya.js";
import { fetchHistoricalBars } from "./yahooFetcher.js";
import { broadcastEvent } from "./sseManager.js";
import { logger } from "./logger.js";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ScanEntry {
  symbol: string;
  score: number;
  aboveVwap: boolean;
  mtfAlignment: "FULL" | "PARTIAL" | "NONE";
  isPullback: boolean;
  orderFlowBias: "BUYING" | "SELLING" | "BALANCED";
  distancePct: number;
}

type Rule = typeof autoTradeRulesTable.$inferSelect;
type Conditions = {
  minVwapScore?: number;
  requireAboveVwap?: boolean;
  requireMtfFull?: boolean;
  maxDistancePct?: number;
  requirePullback?: boolean;
  requireMarketRegimeBull?: boolean;
  requireBuyFlow?: boolean;
};
type Action = {
  type: "BUY" | "SELL" | "ALERT_ONLY";
  quantity?: number;
  quantityMode?: "fixed" | "capital_pct";
  capitalPct?: number;
  priceType: "MKT" | "LMT";
  product: "C" | "M";
};

// ─── Scheduler state (shared with routes for status endpoint) ─────────────────

export interface AutoTradeSchedulerStatus {
  running: boolean;
  lastCheckAt: string | null;
  nextCheckAt: string | null;
  lastCheckResults: {
    rulesEvaluated: number;
    stocksScanned: number;
    triggersFired: number;
    skipped: number;
    matches: Array<{ rule: string; symbol: string; status: string }>;
  } | null;
}

const status: AutoTradeSchedulerStatus = {
  running: false,
  lastCheckAt: null,
  nextCheckAt: null,
  lastCheckResults: null,
};

export function getAutoTradeStatus(): AutoTradeSchedulerStatus {
  return { ...status };
}

// ─── Market regime cache ───────────────────────────────────────────────────────

let regimeCache: { aboveEma20: boolean; expiresAt: number } | null = null;

async function getMarketRegime(): Promise<boolean> {
  if (regimeCache && Date.now() < regimeCache.expiresAt) {
    return regimeCache.aboveEma20;
  }
  try {
    const bars = await fetchHistoricalBars("^NSEI", "3mo");
    if (bars.length < 22) return true; // assume bull if no data
    const closes = bars.map(b => b.close);
    const k = 2 / 21;
    let ema = closes.slice(0, 20).reduce((a, b) => a + b, 0) / 20;
    for (let i = 20; i < closes.length; i++) ema = closes[i] * k + ema * (1 - k);
    const aboveEma20 = closes[closes.length - 1] > ema;
    regimeCache = { aboveEma20, expiresAt: Date.now() + 30 * 60 * 1000 };
    return aboveEma20;
  } catch {
    return true; // assume bull on error
  }
}

// ─── Condition evaluator ──────────────────────────────────────────────────────

export function checkConditions(
  cond: Conditions,
  entry: ScanEntry,
  marketRegimeBull: boolean,
): { pass: boolean; reason: string } {
  const checks: string[] = [];
  const fails: string[] = [];

  if (cond.minVwapScore !== undefined) {
    if (entry.score >= cond.minVwapScore) checks.push(`Score ${entry.score}≥${cond.minVwapScore}`);
    else fails.push(`Score ${entry.score}<${cond.minVwapScore}`);
  }
  if (cond.requireAboveVwap) {
    if (entry.aboveVwap) checks.push("Above VWAP");
    else fails.push("Below VWAP");
  }
  if (cond.requireMtfFull) {
    if (entry.mtfAlignment === "FULL") checks.push("MTF FULL");
    else fails.push(`MTF ${entry.mtfAlignment}`);
  }
  if (cond.requirePullback) {
    if (entry.isPullback) checks.push("Pullback setup");
    else fails.push("No pullback");
  }
  if (cond.requireMarketRegimeBull) {
    if (marketRegimeBull) checks.push("Bull regime");
    else fails.push("Bear regime (Nifty below 20EMA)");
  }
  if (cond.requireBuyFlow) {
    if (entry.orderFlowBias === "BUYING") checks.push("Buy flow");
    else fails.push(`Flow: ${entry.orderFlowBias}`);
  }
  if (cond.maxDistancePct !== undefined) {
    if (Math.abs(entry.distancePct) <= cond.maxDistancePct) checks.push(`Dist ${entry.distancePct.toFixed(1)}%≤${cond.maxDistancePct}%`);
    else fails.push(`Dist ${entry.distancePct.toFixed(1)}%>${cond.maxDistancePct}%`);
  }

  if (fails.length > 0) {
    return { pass: false, reason: `Failed: ${fails.join(", ")}` };
  }
  const passStr = checks.length > 0 ? checks.join(", ") : "No conditions (always triggers)";
  return { pass: true, reason: `Conditions met: ${passStr}` };
}

// ─── Trigger executor (also used by manual trigger route) ─────────────────────

export async function executeTrigger(
  rule: Rule,
  symbol: string,
  reason: string,
): Promise<{ ok: boolean; orderId?: string; error?: string; dryRun?: boolean; status: string }> {
  const action = rule.action as Action;
  const isDryRun = action.type === "ALERT_ONLY";
  const shoonyaStatus = getShoonyaStatus();

  // Fetch current price (used for both capital_pct sizing AND P&L tracking)
  let fillPrice: number | null = null;
  try {
    const bars = await fetchHistoricalBars(`${symbol}.NS`, "1mo");
    if (bars.length) fillPrice = bars[bars.length - 1].close;
  } catch { /* non-fatal */ }

  // Determine quantity
  let qty = action.quantity ?? 1;
  if (action.quantityMode === "capital_pct" && action.capitalPct) {
    try {
      const funds = await getFunds();
      if (funds.ok && funds.funds) {
        const available = parseFloat(funds.funds.cash ?? funds.funds.marginAvailable ?? "10000");
        const price = fillPrice ?? 100;
        qty = Math.max(1, Math.floor((available * action.capitalPct / 100) / price));
      }
    } catch { /* fallback to qty=1 */ }
  }

  let orderId: string | undefined;
  let logStatus = "TRIGGERED";
  let logError: string | undefined;

  if (!isDryRun) {
    if (!shoonyaStatus.connected) {
      logStatus = "FAILED";
      logError = "Shoonya not connected";
    } else {
      try {
        const result = await placeOrder({
          symbol,
          exchange: "NSE",
          transactionType: action.type === "BUY" ? "B" : "S",
          quantity: qty,
          price: 0,
          product: action.product,
          priceType: action.priceType,
          retention: "DAY",
          remarks: `AutoTrade: ${rule.name}`,
        });
        if (result.ok) {
          orderId = result.orderId;
          logStatus = "ORDER_PLACED";
        } else {
          logStatus = "FAILED";
          logError = result.error;
        }
      } catch (err: any) {
        logStatus = "FAILED";
        logError = err.message;
      }
    }
  } else {
    logStatus = "ALERT_SENT";
  }

  await db.insert(autoTradeLogsTable).values({
    ruleId: rule.id,
    ruleName: rule.name,
    symbol,
    action: action.type,
    triggerReason: reason,
    orderId: orderId ?? null,
    status: logStatus,
    price: fillPrice,
    quantity: qty,
    error: logError ?? null,
  });

  await db.update(autoTradeRulesTable)
    .set({ lastTriggeredAt: new Date(), tradesTodayCount: (rule.tradesTodayCount ?? 0) + 1 })
    .where(eq(autoTradeRulesTable.id, rule.id));

  // Broadcast to all connected SSE clients so the browser gets a push notification
  broadcastEvent({
    type: "autotrade_trigger",
    data: {
      ruleName: rule.name,
      symbol,
      action: action.type,
      status: logStatus,
      orderId: orderId ?? null,
      error: logError ?? null,
      quantity: qty,
      isDryRun,
      reason,
      timestamp: new Date().toISOString(),
    },
  });

  logger.info({ ruleId: rule.id, symbol, logStatus, orderId }, "Auto-trade rule triggered");
  return { ok: logStatus !== "FAILED", orderId, error: logError, dryRun: isDryRun, status: logStatus };
}

// ─── Main evaluation cycle ────────────────────────────────────────────────────

export async function runAutoTradeCheck(scanEntries: ScanEntry[]): Promise<void> {
  const rules = await db
    .select()
    .from(autoTradeRulesTable)
    .where(eq(autoTradeRulesTable.enabled, true));

  if (rules.length === 0) {
    logger.info("AutoTrade: no enabled rules, skipping check");
    return;
  }

  const marketRegimeBull = await getMarketRegime();
  const matches: Array<{ rule: string; symbol: string; status: string }> = [];
  let triggersFired = 0;
  let skipped = 0;

  for (const rule of rules) {
    const cond = rule.conditions as Conditions;

    // Guard: max trades per day
    if ((rule.tradesTodayCount ?? 0) >= rule.maxTradesPerDay) {
      skipped++;
      logger.debug({ ruleId: rule.id, ruleName: rule.name }, "AutoTrade: daily limit reached, skipping rule");
      continue;
    }

    // Determine candidate stocks
    const candidates: ScanEntry[] = rule.symbol
      ? scanEntries.filter(e => e.symbol === rule.symbol)
      : scanEntries;

    for (const entry of candidates) {
      const { pass, reason } = checkConditions(cond, entry, marketRegimeBull);
      if (!pass) continue;

      logger.info({ ruleId: rule.id, ruleName: rule.name, symbol: entry.symbol, reason }, "AutoTrade: conditions met, firing trigger");

      const result = await executeTrigger(rule, entry.symbol, `Scheduler: ${reason}`);
      matches.push({ rule: rule.name, symbol: entry.symbol, status: result.status });
      triggersFired++;

      // Re-check daily limit after each trigger (tradesTodayCount was incremented)
      const fresh = await db.select({ tradesTodayCount: autoTradeRulesTable.tradesTodayCount })
        .from(autoTradeRulesTable).where(eq(autoTradeRulesTable.id, rule.id)).limit(1);
      if ((fresh[0]?.tradesTodayCount ?? 0) >= rule.maxTradesPerDay) break;
    }
  }

  status.lastCheckResults = {
    rulesEvaluated: rules.length,
    stocksScanned: scanEntries.length,
    triggersFired,
    skipped,
    matches,
  };

  logger.info({ rulesEvaluated: rules.length, stocksScanned: scanEntries.length, triggersFired, skipped }, "AutoTrade: check cycle complete");
}

// ─── Daily reset ──────────────────────────────────────────────────────────────

export async function resetDailyTradeCounts(): Promise<void> {
  try {
    await db.update(autoTradeRulesTable).set({ tradesTodayCount: 0 });
    logger.info("AutoTrade: daily trade counts reset");
  } catch (err) {
    logger.error({ err }, "AutoTrade: failed to reset daily counts");
  }
}

// ─── Start/stop scheduler loop ────────────────────────────────────────────────

let autoTradeInterval: ReturnType<typeof setInterval> | null = null;
const CHECK_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

export function startAutoTradeScheduler(getScanEntries: () => Promise<ScanEntry[]>): void {
  if (autoTradeInterval) return;

  status.running = true;
  status.nextCheckAt = new Date(Date.now() + CHECK_INTERVAL_MS).toISOString();

  logger.info("AutoTrade: scheduler started (5-min interval during market hours)");

  autoTradeInterval = setInterval(async () => {
    const { isMarketOpen } = await import("./scheduler.js");
    if (!isMarketOpen()) {
      logger.debug("AutoTrade: market closed, skipping check");
      status.nextCheckAt = new Date(Date.now() + CHECK_INTERVAL_MS).toISOString();
      return;
    }

    status.lastCheckAt = new Date().toISOString();
    status.nextCheckAt = new Date(Date.now() + CHECK_INTERVAL_MS).toISOString();

    try {
      const entries = await getScanEntries();
      await runAutoTradeCheck(entries);
    } catch (err) {
      logger.error({ err }, "AutoTrade: check cycle error");
    }
  }, CHECK_INTERVAL_MS);
}

export function stopAutoTradeScheduler(): void {
  if (autoTradeInterval) {
    clearInterval(autoTradeInterval);
    autoTradeInterval = null;
    status.running = false;
  }
}
