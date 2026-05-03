import { Router } from "express";
import { db, autoTradeRulesTable, autoTradeLogsTable } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import { z } from "zod/v4";
import { placeOrder, getShoonyaStatus, getFunds } from "../lib/shoonya.js";
import { fetchHistoricalBars } from "../lib/yahooFetcher.js";
import { computeAllIndicators } from "../lib/indicators.js";
import { logger } from "../lib/logger.js";

const router = Router();

const ConditionsSchema = z.object({
  minVwapScore:           z.number().min(-4).max(6).optional(),
  requireAboveVwap:       z.boolean().optional(),
  requireMtfFull:         z.boolean().optional(),
  maxDistancePct:         z.number().optional(),
  requirePullback:        z.boolean().optional(),
  requireMarketRegimeBull:z.boolean().optional(),
  requireBuyFlow:         z.boolean().optional(),
});

const ActionSchema = z.object({
  type:         z.enum(["BUY", "SELL", "ALERT_ONLY"]),
  quantity:     z.number().int().positive().optional(),
  quantityMode: z.enum(["fixed", "capital_pct"]).optional(),
  capitalPct:   z.number().min(0.5).max(100).optional(),
  priceType:    z.enum(["MKT", "LMT"]),
  product:      z.enum(["C", "M"]),
});

const RuleSchema = z.object({
  name:            z.string().min(1),
  symbol:          z.string().optional(),
  conditions:      ConditionsSchema,
  action:          ActionSchema,
  enabled:         z.boolean().default(true),
  maxTradesPerDay: z.number().int().min(1).max(10).default(1),
});

// GET /api/autotrade/rules
router.get("/autotrade/rules", async (req, res) => {
  const rules = await db.select().from(autoTradeRulesTable).orderBy(desc(autoTradeRulesTable.createdAt));
  res.json({ rules });
});

// GET /api/autotrade/logs
router.get("/autotrade/logs", async (req, res) => {
  const logs = await db.select().from(autoTradeLogsTable).orderBy(desc(autoTradeLogsTable.createdAt)).limit(50);
  res.json({ logs });
});

// POST /api/autotrade/rules
router.post("/autotrade/rules", async (req, res) => {
  const parsed = RuleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Validation failed", details: parsed.error.issues });
    return;
  }
  const { name, symbol, conditions, action, enabled, maxTradesPerDay } = parsed.data;
  const [rule] = await db.insert(autoTradeRulesTable).values({
    name, symbol: symbol ?? null, conditions, action, enabled, maxTradesPerDay, tradesTodayCount: 0,
  }).returning();
  req.log.info({ ruleId: rule.id, name }, "Auto-trade rule created");
  res.json({ ok: true, rule });
});

// PUT /api/autotrade/rules/:id — update (including toggle enabled)
router.put("/autotrade/rules/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  const parsed = RuleSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Validation failed" });
    return;
  }
  const [rule] = await db.update(autoTradeRulesTable).set(parsed.data).where(eq(autoTradeRulesTable.id, id)).returning();
  if (!rule) { res.status(404).json({ error: "Rule not found" }); return; }
  res.json({ ok: true, rule });
});

// DELETE /api/autotrade/rules/:id
router.delete("/autotrade/rules/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  await db.delete(autoTradeRulesTable).where(eq(autoTradeRulesTable.id, id));
  res.json({ ok: true });
});

// POST /api/autotrade/rules/:id/trigger — manual test trigger
router.post("/autotrade/rules/:id/trigger", async (req, res) => {
  const id = parseInt(req.params.id);
  const [rule] = await db.select().from(autoTradeRulesTable).where(eq(autoTradeRulesTable.id, id));
  if (!rule) { res.status(404).json({ error: "Rule not found" }); return; }

  const symbol = req.body.symbol ?? rule.symbol;
  if (!symbol) { res.status(400).json({ error: "No symbol specified" }); return; }

  const result = await executeTrigger(rule as any, symbol, "Manual trigger from UI");
  res.json(result);
});

// ─── Core trigger executor ────────────────────────────────────────────────────

export async function executeTrigger(
  rule: typeof autoTradeRulesTable.$inferSelect,
  symbol: string,
  reason: string,
): Promise<{ ok: boolean; orderId?: string; error?: string; dryRun?: boolean }> {
  const action = rule.action as { type: string; quantity?: number; quantityMode?: string; capitalPct?: number; priceType: string; product: string };
  const isDryRun = action.type === "ALERT_ONLY";
  const status = getShoonyaStatus();

  // Determine quantity
  let qty = action.quantity ?? 1;
  if (action.quantityMode === "capital_pct" && action.capitalPct) {
    try {
      const funds = await getFunds();
      if (funds.ok && funds.funds) {
        const available = parseFloat(funds.funds.cash ?? funds.funds.marginAvailable ?? "10000");
        const bars = await fetchHistoricalBars(`${symbol}.NS`, "1mo");
        const price = bars.length ? bars[bars.length - 1].close : 100;
        qty = Math.max(1, Math.floor((available * action.capitalPct / 100) / price));
      }
    } catch { /* fallback to qty=1 */ }
  }

  let orderId: string | undefined;
  let logStatus = "TRIGGERED";
  let logError: string | undefined;

  if (!isDryRun) {
    if (!status.connected) {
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
          product: action.product as "C" | "M",
          priceType: action.priceType as "MKT" | "LMT",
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

  // Log the trigger
  await db.insert(autoTradeLogsTable).values({
    ruleId: rule.id,
    ruleName: rule.name,
    symbol,
    action: action.type,
    triggerReason: reason,
    orderId: orderId ?? null,
    status: logStatus,
    price: null,
    quantity: qty,
    error: logError ?? null,
  });

  // Update rule last triggered
  await db.update(autoTradeRulesTable)
    .set({ lastTriggeredAt: new Date(), tradesTodayCount: (rule.tradesTodayCount ?? 0) + 1 })
    .where(eq(autoTradeRulesTable.id, rule.id));

  logger.info({ ruleId: rule.id, symbol, logStatus, orderId }, "Auto-trade rule triggered");
  return { ok: logStatus !== "FAILED", orderId, error: logError, dryRun: isDryRun };
}

export default router;
