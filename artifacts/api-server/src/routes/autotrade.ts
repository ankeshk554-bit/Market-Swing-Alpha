import { Router } from "express";
import { db, autoTradeRulesTable, autoTradeLogsTable } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import { z } from "zod/v4";
import { logger } from "../lib/logger.js";
import { executeTrigger, getAutoTradeStatus } from "../lib/autoTradeEngine.js";

const router = Router();

const ConditionsSchema = z.object({
  minVwapScore:            z.number().min(-4).max(6).optional(),
  requireAboveVwap:        z.boolean().optional(),
  requireMtfFull:          z.boolean().optional(),
  maxDistancePct:          z.number().optional(),
  requirePullback:         z.boolean().optional(),
  requireMarketRegimeBull: z.boolean().optional(),
  requireBuyFlow:          z.boolean().optional(),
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
router.get("/autotrade/rules", async (_req, res) => {
  const rules = await db.select().from(autoTradeRulesTable).orderBy(desc(autoTradeRulesTable.createdAt));
  res.json({ rules });
});

// GET /api/autotrade/logs
router.get("/autotrade/logs", async (_req, res) => {
  const logs = await db.select().from(autoTradeLogsTable).orderBy(desc(autoTradeLogsTable.createdAt)).limit(100);
  res.json({ logs });
});

// GET /api/autotrade/scheduler-status
router.get("/autotrade/scheduler-status", (_req, res) => {
  res.json(getAutoTradeStatus());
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
  const [rule] = await db.update(autoTradeRulesTable).set(parsed.data as any).where(eq(autoTradeRulesTable.id, id)).returning();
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

  const result = await executeTrigger(rule, symbol, "Manual trigger from UI");
  res.json(result);
});

// POST /api/autotrade/check-now — manually fire a scheduler check cycle
router.post("/autotrade/check-now", async (req, res) => {
  try {
    const { runVWAPScan } = await import("./screener.js");
    const { runAutoTradeCheck } = await import("../lib/autoTradeEngine.js");
    const scan = await runVWAPScan();
    const entries = scan.map(e => ({
      symbol: e.symbol, score: e.score, aboveVwap: e.aboveVwap,
      mtfAlignment: e.mtfAlignment, isPullback: e.isPullback,
      orderFlowBias: e.orderFlowBias, distancePct: e.distancePct,
    }));
    await runAutoTradeCheck(entries);
    res.json({ ok: true, stocksScanned: entries.length, schedulerStatus: getAutoTradeStatus() });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

export default router;
