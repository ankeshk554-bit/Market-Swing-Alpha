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
import { eq, and } from "drizzle-orm";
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

// ─── Stop-Loss / Take-Profit auto-exit ────────────────────────────────────────

export async function runStopLossTakeProfitCheck(): Promise<void> {
  // 1. Get enabled BUY rules that have SL or TP set
  const rules = await db.select().from(autoTradeRulesTable).where(eq(autoTradeRulesTable.enabled, true));
  const slTpRules = rules.filter(r => {
    const act = r.action as Action;
    return act.type === "BUY" && (r.stopLossPct != null || r.takeProfitPct != null);
  });
  if (slTpRules.length === 0) return;

  const slTpIds = new Set(slTpRules.map(r => r.id));

  // 2. Fetch all ORDER_PLACED logs for those rules
  const allLogs = await db.select().from(autoTradeLogsTable).where(eq(autoTradeLogsTable.status, "ORDER_PLACED"));
  const relevantLogs = allLogs.filter(l => slTpIds.has(l.ruleId));

  // 3. Build position map: ruleId:symbol → {rule, symbol, buys[], sells[]}
  type PosEntry = {
    rule: typeof rules[0];
    symbol: string;
    buys: { qty: number; price: number }[];
    sells: { qty: number; price: number }[];
  };
  const posMap = new Map<string, PosEntry>();

  for (const log of relevantLogs) {
    const rule = slTpRules.find(r => r.id === log.ruleId);
    if (!rule) continue;
    const key = `${log.ruleId}:${log.symbol}`;
    if (!posMap.has(key)) posMap.set(key, { rule, symbol: log.symbol, buys: [], sells: [] });
    const pos = posMap.get(key)!;
    const price = log.price ?? 0;
    const qty = log.quantity ?? 0;
    if (log.action === "BUY")  pos.buys.push({ qty, price });
    if (log.action === "SELL") pos.sells.push({ qty, price });
  }

  // 4. For each open position, check SL/TP
  for (const pos of posMap.values()) {
    const totalBuyQty  = pos.buys.reduce((s, b) => s + b.qty, 0);
    const totalSellQty = pos.sells.reduce((s, b) => s + b.qty, 0);
    const netQty = totalBuyQty - totalSellQty;
    if (netQty <= 0) continue;

    const avgEntry = totalBuyQty > 0
      ? pos.buys.reduce((s, b) => s + b.price * b.qty, 0) / totalBuyQty
      : 0;
    if (avgEntry <= 0) continue;

    // Fetch current market price
    let currentPrice: number | null = null;
    try {
      const bars = await fetchHistoricalBars(`${pos.symbol}.NS`, "1mo");
      if (bars.length) currentPrice = bars[bars.length - 1].close;
    } catch { continue; }
    if (!currentPrice) continue;

    const changePct = ((currentPrice - avgEntry) / avgEntry) * 100;
    const sl = pos.rule.stopLossPct;
    const tp = pos.rule.takeProfitPct;

    let exitReason: string | null = null;
    let exitType: "STOP_LOSS" | "TAKE_PROFIT" | null = null;
    if (sl != null && changePct <= -sl) {
      exitReason = `Stop Loss: ${changePct.toFixed(2)}% (limit: -${sl}%)`;
      exitType = "STOP_LOSS";
    } else if (tp != null && changePct >= tp) {
      exitReason = `Take Profit: +${changePct.toFixed(2)}% (target: +${tp}%)`;
      exitType = "TAKE_PROFIT";
    }
    if (!exitReason || !exitType) continue;

    logger.info({ ruleId: pos.rule.id, symbol: pos.symbol, changePct: changePct.toFixed(2), exitType }, "AutoTrade: SL/TP triggered, placing exit order");

    // Place market SELL for netQty
    const shoonyaStatus = getShoonyaStatus();
    const origAction = pos.rule.action as Action;
    let orderId: string | undefined;
    let logStatus = "ORDER_PLACED";
    let logError: string | undefined;

    if (!shoonyaStatus.connected) {
      logStatus = "FAILED";
      logError = "Shoonya not connected";
    } else {
      try {
        const result = await placeOrder({
          symbol: pos.symbol,
          exchange: "NSE",
          transactionType: "S",
          quantity: netQty,
          price: 0,
          product: origAction.product,
          priceType: "MKT",
          retention: "DAY",
          remarks: `AutoTrade SL/TP: ${pos.rule.name} — ${exitReason}`,
        });
        if (result.ok) {
          orderId = result.orderId;
        } else {
          logStatus = "FAILED";
          logError = result.error;
        }
      } catch (err: any) {
        logStatus = "FAILED";
        logError = err.message;
      }
    }

    await db.insert(autoTradeLogsTable).values({
      ruleId: pos.rule.id,
      ruleName: pos.rule.name,
      symbol: pos.symbol,
      action: "SELL",
      triggerReason: exitReason,
      orderId: orderId ?? null,
      status: logStatus,
      price: currentPrice,
      quantity: netQty,
      error: logError ?? null,
    });

    broadcastEvent({
      type: "autotrade_trigger",
      data: {
        ruleName: pos.rule.name,
        symbol: pos.symbol,
        action: "SELL",
        status: logStatus,
        orderId: orderId ?? null,
        error: logError ?? null,
        quantity: netQty,
        isDryRun: false,
        reason: exitReason,
        exitType,
        timestamp: new Date().toISOString(),
      },
    });
  }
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
      await runStopLossTakeProfitCheck();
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
