import { Router } from "express";
import { db, autoTradeRulesTable, autoTradeLogsTable } from "@workspace/db";
import { eq, desc, and, gte, inArray } from "drizzle-orm";
import { z } from "zod/v4";
import { logger } from "../lib/logger.js";
import { executeTrigger, getAutoTradeStatus } from "../lib/autoTradeEngine.js";
import { fetchHistoricalBars } from "../lib/yahooFetcher.js";
import { refreshStaleStocks } from "../lib/dataRefresher.js";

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
  stopLossPct:     z.number().min(0.1).max(50).nullable().optional(),
  takeProfitPct:   z.number().min(0.1).max(200).nullable().optional(),
});

// GET /api/autotrade/rules
router.get("/autotrade/rules", async (_req, res) => {
  refreshStaleStocks().catch(() => {});
  const rules = await db.select().from(autoTradeRulesTable).orderBy(desc(autoTradeRulesTable.createdAt));
  res.json({ rules });
});

// GET /api/autotrade/logs
router.get("/autotrade/logs", async (_req, res) => {
  refreshStaleStocks().catch(() => {});
  const logs = await db.select().from(autoTradeLogsTable).orderBy(desc(autoTradeLogsTable.createdAt)).limit(100);
  res.json({ logs });
});

// GET /api/autotrade/scheduler-status
router.get("/autotrade/scheduler-status", (_req, res) => {
  refreshStaleStocks().catch(() => {});
  res.json(getAutoTradeStatus());
});

// POST /api/autotrade/rules
router.post("/autotrade/rules", async (req, res) => {
  const parsed = RuleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Validation failed", details: parsed.error.issues });
    return;
  }
  const { name, symbol, conditions, action, enabled, maxTradesPerDay, stopLossPct, takeProfitPct } = parsed.data;
  const [rule] = await db.insert(autoTradeRulesTable).values({
    name, symbol: symbol ?? null, conditions, action, enabled, maxTradesPerDay, tradesTodayCount: 0,
    stopLossPct: stopLossPct ?? null, takeProfitPct: takeProfitPct ?? null,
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

// GET /api/autotrade/daily-pnl — today's auto-trade P&L summary
router.get("/autotrade/daily-pnl", async (_req, res) => {
  refreshStaleStocks().catch(() => {});
  try {
    // IST midnight today
    const nowIST = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    const todayIST = new Date(Date.UTC(nowIST.getUTCFullYear(), nowIST.getUTCMonth(), nowIST.getUTCDate()));
    const todayCutoff = new Date(todayIST.getTime() - 5.5 * 60 * 60 * 1000); // back to UTC

    const todayLogs = await db
      .select()
      .from(autoTradeLogsTable)
      .where(and(eq(autoTradeLogsTable.status, "ORDER_PLACED"), gte(autoTradeLogsTable.createdAt, todayCutoff)))
      .orderBy(desc(autoTradeLogsTable.createdAt));

    if (todayLogs.length === 0) {
      res.json({
        date: nowIST.toISOString().split("T")[0],
        totalOrders: 0,
        buyOrders: 0,
        sellOrders: 0,
        totalInvested: 0,
        currentValue: 0,
        unrealizedPnl: 0,
        unrealizedPnlPct: 0,
        realizedPnl: 0,
        totalPnl: 0,
        positions: [],
      });
      return;
    }

    // Fetch current prices for each unique symbol
    const uniqueSymbols = [...new Set(todayLogs.map(l => l.symbol))];
    const currentPrices: Record<string, number> = {};
    await Promise.all(
      uniqueSymbols.map(async sym => {
        try {
          const bars = await fetchHistoricalBars(`${sym}.NS`, "1mo");
          if (bars.length) currentPrices[sym] = bars[bars.length - 1].close;
        } catch { /* skip */ }
      })
    );

    // Build per-symbol position summary
    type PositionSummary = {
      symbol: string;
      buyOrders: number;
      sellOrders: number;
      totalBuyQty: number;
      totalSellQty: number;
      avgEntryPrice: number | null;
      avgExitPrice: number | null;
      currentPrice: number | null;
      investedAmount: number;
      currentValue: number;
      unrealizedPnl: number;
      unrealizedPnlPct: number;
      realizedPnl: number;
      netQty: number;
      orders: Array<{ action: string; qty: number; price: number | null; orderId: string | null; time: string }>;
    };

    const posMap: Record<string, PositionSummary> = {};
    for (const log of todayLogs) {
      if (!posMap[log.symbol]) {
        posMap[log.symbol] = {
          symbol: log.symbol,
          buyOrders: 0, sellOrders: 0,
          totalBuyQty: 0, totalSellQty: 0,
          avgEntryPrice: null, avgExitPrice: null,
          currentPrice: currentPrices[log.symbol] ?? null,
          investedAmount: 0, currentValue: 0,
          unrealizedPnl: 0, unrealizedPnlPct: 0,
          realizedPnl: 0, netQty: 0,
          orders: [],
        };
      }
      const pos = posMap[log.symbol];
      const qty = log.quantity ?? 0;
      const price = log.price ?? null;

      pos.orders.push({ action: log.action, qty, price, orderId: log.orderId ?? null, time: log.createdAt.toISOString() });

      if (log.action === "BUY") {
        pos.buyOrders++;
        pos.totalBuyQty += qty;
        const cost = (price ?? 0) * qty;
        pos.investedAmount += cost;
        // Weighted average entry
        if (price !== null) {
          pos.avgEntryPrice = pos.avgEntryPrice === null
            ? price
            : (pos.avgEntryPrice * (pos.totalBuyQty - qty) + price * qty) / pos.totalBuyQty;
        }
      } else if (log.action === "SELL") {
        pos.sellOrders++;
        pos.totalSellQty += qty;
        if (price !== null) {
          pos.avgExitPrice = pos.avgExitPrice === null
            ? price
            : (pos.avgExitPrice * (pos.totalSellQty - qty) + price * qty) / pos.totalSellQty;
        }
      }
    }

    // Calculate P&L for each position
    let totalInvested = 0;
    let totalCurrentValue = 0;
    let totalUnrealized = 0;
    let totalRealized = 0;

    const positions = Object.values(posMap).map(pos => {
      const netQty = pos.totalBuyQty - pos.totalSellQty;
      pos.netQty = netQty;

      // Unrealized: open long = net qty × (current - avg_entry)
      if (netQty > 0 && pos.avgEntryPrice !== null && pos.currentPrice !== null) {
        pos.currentValue = netQty * pos.currentPrice;
        pos.unrealizedPnl = (pos.currentPrice - pos.avgEntryPrice) * netQty;
        pos.unrealizedPnlPct = (pos.unrealizedPnl / (pos.avgEntryPrice * netQty)) * 100;
      }

      // Realized: matched sells × (exit - entry)
      const matchedQty = Math.min(pos.totalBuyQty, pos.totalSellQty);
      if (matchedQty > 0 && pos.avgEntryPrice !== null && pos.avgExitPrice !== null) {
        pos.realizedPnl = (pos.avgExitPrice - pos.avgEntryPrice) * matchedQty;
      }

      totalInvested += pos.investedAmount;
      totalCurrentValue += pos.currentValue;
      totalUnrealized += pos.unrealizedPnl;
      totalRealized += pos.realizedPnl;

      return pos;
    });

    const totalPnl = totalUnrealized + totalRealized;
    const totalPnlPct = totalInvested > 0 ? (totalPnl / totalInvested) * 100 : 0;

    res.json({
      date: nowIST.toISOString().split("T")[0],
      totalOrders: todayLogs.length,
      buyOrders: todayLogs.filter(l => l.action === "BUY").length,
      sellOrders: todayLogs.filter(l => l.action === "SELL").length,
      totalInvested: parseFloat(totalInvested.toFixed(2)),
      currentValue: parseFloat(totalCurrentValue.toFixed(2)),
      unrealizedPnl: parseFloat(totalUnrealized.toFixed(2)),
      unrealizedPnlPct: parseFloat((totalInvested > 0 ? (totalUnrealized / totalInvested) * 100 : 0).toFixed(2)),
      realizedPnl: parseFloat(totalRealized.toFixed(2)),
      totalPnl: parseFloat(totalPnl.toFixed(2)),
      totalPnlPct: parseFloat(totalPnlPct.toFixed(2)),
      positions: positions.map(p => ({
        ...p,
        investedAmount: parseFloat(p.investedAmount.toFixed(2)),
        currentValue: parseFloat(p.currentValue.toFixed(2)),
        unrealizedPnl: parseFloat(p.unrealizedPnl.toFixed(2)),
        unrealizedPnlPct: parseFloat(p.unrealizedPnlPct.toFixed(2)),
        realizedPnl: parseFloat(p.realizedPnl.toFixed(2)),
        avgEntryPrice: p.avgEntryPrice !== null ? parseFloat(p.avgEntryPrice.toFixed(2)) : null,
        avgExitPrice: p.avgExitPrice !== null ? parseFloat(p.avgExitPrice.toFixed(2)) : null,
        currentPrice: p.currentPrice !== null ? parseFloat(p.currentPrice.toFixed(2)) : null,
      })),
    });
  } catch (err: any) {
    logger.error({ err }, "daily-pnl route error");
    res.status(500).json({ error: err.message });
  }
});

// GET /api/autotrade/weekly-pnl — last 5 trading-day P&L bars
router.get("/autotrade/weekly-pnl", async (_req, res) => {
  refreshStaleStocks().catch(() => {});
  try {
    // Build last-5 trading days in IST (Mon–Fri)
    const IST = 5.5 * 60 * 60 * 1000;
    const nowIST = new Date(Date.now() + IST);

    const tradingDays: { date: string; label: string; utcStart: Date; utcEnd: Date; isToday: boolean }[] = [];
    let cursor = new Date(nowIST);
    while (tradingDays.length < 5) {
      const dow = cursor.getUTCDay();
      if (dow !== 0 && dow !== 6) {
        const yyyy = cursor.getUTCFullYear();
        const mm   = cursor.getUTCMonth();
        const dd   = cursor.getUTCDate();
        // IST midnight → UTC
        const istMidnight = new Date(Date.UTC(yyyy, mm, dd) - IST);
        const istMidnightNext = new Date(istMidnight.getTime() + 24 * 60 * 60 * 1000);
        const dayLabel = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][dow];
        const dateStr = `${yyyy}-${String(mm+1).padStart(2,"0")}-${String(dd).padStart(2,"0")}`;
        const isToday = dateStr === nowIST.toISOString().split("T")[0];
        tradingDays.push({ date: dateStr, label: isToday ? "Today" : dayLabel, utcStart: istMidnight, utcEnd: istMidnightNext, isToday });
      }
      cursor.setUTCDate(cursor.getUTCDate() - 1);
    }
    tradingDays.reverse(); // oldest first

    // Fetch current prices once for today's open positions
    const todayEntry = tradingDays.find(d => d.isToday);
    let currentPrices: Record<string, number> = {};
    if (todayEntry) {
      const todayLogs = await db.select().from(autoTradeLogsTable)
        .where(and(eq(autoTradeLogsTable.status, "ORDER_PLACED"), gte(autoTradeLogsTable.createdAt, todayEntry.utcStart)));
      const syms = [...new Set(todayLogs.map(l => l.symbol))];
      await Promise.all(syms.map(async sym => {
        try {
          const bars = await fetchHistoricalBars(`${sym}.NS`, "1mo");
          if (bars.length) currentPrices[sym] = bars[bars.length - 1].close;
        } catch { /* skip */ }
      }));
    }

    const result = await Promise.all(tradingDays.map(async day => {
      const logs = await db.select().from(autoTradeLogsTable)
        .where(and(
          eq(autoTradeLogsTable.status, "ORDER_PLACED"),
          gte(autoTradeLogsTable.createdAt, day.utcStart),
          // less than next day — use a workaround with desc+limit since we don't have `lt` in this import
        ))
        .orderBy(desc(autoTradeLogsTable.createdAt));

      // Filter to within this day only
      const dayLogs = logs.filter(l => l.createdAt < day.utcEnd);

      if (dayLogs.length === 0) {
        return { date: day.date, label: day.label, isToday: day.isToday, totalPnl: 0, realizedPnl: 0, unrealizedPnl: 0, orderCount: 0, symbols: [] };
      }

      // Group by symbol, calculate P&L
      const symMap: Record<string, { buys: {qty:number;price:number}[]; sells: {qty:number;price:number}[] }> = {};
      for (const log of dayLogs) {
        if (!symMap[log.symbol]) symMap[log.symbol] = { buys: [], sells: [] };
        const price = log.price ?? 0;
        const qty = log.quantity ?? 0;
        if (log.action === "BUY")  symMap[log.symbol].buys.push({qty, price});
        if (log.action === "SELL") symMap[log.symbol].sells.push({qty, price});
      }

      let realized = 0;
      let unrealized = 0;
      const symbols: string[] = [];

      for (const [sym, sides] of Object.entries(symMap)) {
        symbols.push(sym);
        const totalBuyQty  = sides.buys.reduce((s,b)=>s+b.qty,0);
        const totalSellQty = sides.sells.reduce((s,b)=>s+b.qty,0);
        const avgBuy  = totalBuyQty  > 0 ? sides.buys.reduce((s,b)=>s+b.price*b.qty,0)  / totalBuyQty  : 0;
        const avgSell = totalSellQty > 0 ? sides.sells.reduce((s,b)=>s+b.price*b.qty,0) / totalSellQty : 0;

        // Realized: matched BUY→SELL
        const matchedQty = Math.min(totalBuyQty, totalSellQty);
        if (matchedQty > 0 && avgBuy > 0 && avgSell > 0) {
          realized += (avgSell - avgBuy) * matchedQty;
        }

        // Unrealized: open long positions (today only, using live prices)
        const openQty = totalBuyQty - totalSellQty;
        if (openQty > 0 && avgBuy > 0 && day.isToday) {
          const curPrice = currentPrices[sym];
          if (curPrice) unrealized += (curPrice - avgBuy) * openQty;
        }
      }

      const totalPnl = realized + unrealized;
      return {
        date: day.date,
        label: day.label,
        isToday: day.isToday,
        totalPnl: parseFloat(totalPnl.toFixed(2)),
        realizedPnl: parseFloat(realized.toFixed(2)),
        unrealizedPnl: parseFloat(unrealized.toFixed(2)),
        orderCount: dayLogs.length,
        symbols,
      };
    }));

    res.json({ days: result });
  } catch (err: any) {
    logger.error({ err }, "weekly-pnl route error");
    res.status(500).json({ error: err.message });
  }
});

// GET /api/autotrade/rule-performance — 30-day per-rule stats
router.get("/autotrade/rule-performance", async (_req, res) => {
  refreshStaleStocks().catch(() => {});
  try {
    const IST = 5.5 * 60 * 60 * 1000;
    const nowIST = new Date(Date.now() + IST);
    const cutoff30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const [rules, logs] = await Promise.all([
      db.select().from(autoTradeRulesTable).orderBy(desc(autoTradeRulesTable.createdAt)),
      db.select().from(autoTradeLogsTable)
        .where(and(eq(autoTradeLogsTable.status, "ORDER_PLACED"), gte(autoTradeLogsTable.createdAt, cutoff30d)))
        .orderBy(desc(autoTradeLogsTable.createdAt)),
    ]);

    // Group logs by ruleId
    const logsByRule: Record<number, typeof logs> = {};
    for (const log of logs) {
      if (!logsByRule[log.ruleId]) logsByRule[log.ruleId] = [];
      logsByRule[log.ruleId].push(log);
    }

    const ruleStats = rules.map(rule => {
      const ruleLogs = logsByRule[rule.id] ?? [];

      // Group by IST date string → by symbol → BUY/SELL
      const dayMap: Record<string, Record<string, { buys: {qty:number;price:number}[]; sells: {qty:number;price:number}[] }>> = {};
      const symbolSet = new Set<string>();

      for (const log of ruleLogs) {
        const logIST = new Date(log.createdAt.getTime() + IST);
        const dateKey = logIST.toISOString().split("T")[0];
        if (!dayMap[dateKey]) dayMap[dateKey] = {};
        if (!dayMap[dateKey][log.symbol]) dayMap[dateKey][log.symbol] = { buys: [], sells: [] };
        const price = log.price ?? 0;
        const qty = log.quantity ?? 0;
        symbolSet.add(log.symbol);
        if (log.action === "BUY")  dayMap[dateKey][log.symbol].buys.push({ qty, price });
        if (log.action === "SELL") dayMap[dateKey][log.symbol].sells.push({ qty, price });
      }

      // Per-day P&L calculation
      let totalRealizedPnl = 0;
      let winDays = 0;
      let lossDays = 0;
      let flatDays = 0;
      let bestDayPnl = 0;
      let worstDayPnl = 0;

      for (const [, symMap] of Object.entries(dayMap)) {
        let dayPnl = 0;
        for (const [, sides] of Object.entries(symMap)) {
          const totalBuyQty  = sides.buys.reduce((s,b) => s + b.qty, 0);
          const totalSellQty = sides.sells.reduce((s,b) => s + b.qty, 0);
          const avgBuy  = totalBuyQty  > 0 ? sides.buys.reduce((s,b)  => s + b.price * b.qty, 0) / totalBuyQty  : 0;
          const avgSell = totalSellQty > 0 ? sides.sells.reduce((s,b) => s + b.price * b.qty, 0) / totalSellQty : 0;
          const matchedQty = Math.min(totalBuyQty, totalSellQty);
          if (matchedQty > 0 && avgBuy > 0 && avgSell > 0) {
            dayPnl += (avgSell - avgBuy) * matchedQty;
          }
        }
        totalRealizedPnl += dayPnl;
        if (dayPnl > 0.01) winDays++;
        else if (dayPnl < -0.01) lossDays++;
        else flatDays++;
        if (dayPnl > bestDayPnl) bestDayPnl = dayPnl;
        if (dayPnl < worstDayPnl) worstDayPnl = dayPnl;
      }

      const activeDays = winDays + lossDays + flatDays;
      const winRate = activeDays > 0 ? Math.round((winDays / (winDays + lossDays || 1)) * 100) : null;

      return {
        id: rule.id,
        name: rule.name,
        symbol: rule.symbol,
        enabled: rule.enabled,
        actionType: rule.action.type,
        totalTriggers: ruleLogs.length,
        activeDays,
        winDays,
        lossDays,
        flatDays,
        winRate,
        totalRealizedPnl: parseFloat(totalRealizedPnl.toFixed(2)),
        avgPnlPerDay: activeDays > 0 ? parseFloat((totalRealizedPnl / activeDays).toFixed(2)) : 0,
        bestDayPnl: parseFloat(bestDayPnl.toFixed(2)),
        worstDayPnl: parseFloat(worstDayPnl.toFixed(2)),
        symbols: [...symbolSet],
        lastTriggeredAt: rule.lastTriggeredAt ? rule.lastTriggeredAt.toISOString() : null,
      };
    });

    const _ = nowIST; // suppress unused warning
    res.json({ rules: ruleStats, generatedAt: new Date().toISOString() });
  } catch (err: any) {
    logger.error({ err }, "rule-performance route error");
    res.status(500).json({ error: err.message });
  }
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

// GET /api/autotrade/export-csv?days=30 — download trade journal as CSV
router.get("/autotrade/export-csv", async (req, res) => {
  refreshStaleStocks().catch(() => {});
  try {
    const days = Math.min(Math.max(parseInt(String(req.query.days ?? "30"), 10) || 30, 1), 365);
    const IST = 5.5 * 60 * 60 * 1000;
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const logs = await db
      .select()
      .from(autoTradeLogsTable)
      .where(and(eq(autoTradeLogsTable.status, "ORDER_PLACED"), gte(autoTradeLogsTable.createdAt, cutoff)))
      .orderBy(desc(autoTradeLogsTable.createdAt));

    // Build per-(dateKey, symbol) running avg-buy tracker for P&L attribution
    // Process oldest-first so BUYs precede SELLs
    const chronological = [...logs].reverse();

    // avgBuy[dateKey][symbol] = { totalQty, totalCost }
    const avgBuy: Record<string, Record<string, { totalQty: number; totalCost: number }>> = {};

    type Row = {
      dateIST: string; timeIST: string; ruleName: string; symbol: string;
      action: string; qty: number; fillPrice: number; orderValue: number;
      realizedPnl: string; orderId: string; error: string;
    };

    const rows: Row[] = [];

    for (const log of chronological) {
      const logIST = new Date(log.createdAt.getTime() + IST);
      const dateKey = logIST.toISOString().split("T")[0];
      const timeIST = logIST.toISOString().split("T")[1].slice(0, 8);
      const price = log.price ?? 0;
      const qty = log.quantity ?? 0;
      const orderValue = parseFloat((price * qty).toFixed(2));

      if (!avgBuy[dateKey]) avgBuy[dateKey] = {};
      if (!avgBuy[dateKey][log.symbol]) avgBuy[dateKey][log.symbol] = { totalQty: 0, totalCost: 0 };

      let realizedPnl = "";

      if (log.action === "BUY") {
        avgBuy[dateKey][log.symbol].totalQty += qty;
        avgBuy[dateKey][log.symbol].totalCost += price * qty;
        realizedPnl = "";
      } else if (log.action === "SELL") {
        const bucket = avgBuy[dateKey][log.symbol];
        if (bucket.totalQty > 0 && price > 0) {
          const avgEntry = bucket.totalCost / bucket.totalQty;
          const pnl = (price - avgEntry) * Math.min(qty, bucket.totalQty);
          realizedPnl = pnl.toFixed(2);
          // Reduce the buy bucket
          const usedQty = Math.min(qty, bucket.totalQty);
          bucket.totalCost -= avgEntry * usedQty;
          bucket.totalQty  -= usedQty;
        }
      }

      rows.push({
        dateIST: dateKey,
        timeIST,
        ruleName: log.ruleName,
        symbol: log.symbol,
        action: log.action,
        qty,
        fillPrice: price,
        orderValue,
        realizedPnl,
        orderId: log.orderId ?? "",
        error: log.error ?? "",
      });
    }

    // Reverse back to newest-first for the export
    rows.reverse();

    const escape = (v: string | number) => {
      const s = String(v);
      return s.includes(",") || s.includes('"') || s.includes("\n") ? `"${s.replace(/"/g, '""')}"` : s;
    };

    const header = ["Date (IST)", "Time (IST)", "Rule", "Symbol", "Action", "Qty", "Fill Price (INR)", "Order Value (INR)", "Realized P&L (INR)", "Order ID", "Error"].join(",");
    const body = rows.map(r =>
      [r.dateIST, r.timeIST, r.ruleName, r.symbol, r.action, r.qty, r.fillPrice, r.orderValue, r.realizedPnl, r.orderId, r.error]
        .map(escape).join(",")
    ).join("\n");

    const filename = `autotrade_journal_${new Date().toISOString().split("T")[0]}_${days}d.csv`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send("\uFEFF" + header + "\n" + body); // BOM for Excel UTF-8 compatibility
  } catch (err: any) {
    logger.error({ err }, "export-csv route error");
    res.status(500).json({ error: err.message });
  }
});

// ─── Backtest helpers ──────────────────────────────────────────────────────────

function btRollingEma(closes: number[], period: number): (number | null)[] {
  const n = closes.length;
  const result: (number | null)[] = Array(n).fill(null);
  if (n < period) return result;
  const k = 2 / (period + 1);
  let prev = closes.slice(0, period).reduce((a, b) => a + b, 0) / period;
  result[period - 1] = prev;
  for (let i = period; i < n; i++) {
    prev = closes[i] * k + prev * (1 - k);
    result[i] = prev;
  }
  return result;
}

// ── Shared trade-stats helper (used by walk-forward split) ──────────────────
type SummaryTrade = { pnlPct: number; holdingDays: number; exitReason: string };
function computeTradeStats(trades: SummaryTrade[]) {
  if (trades.length === 0) {
    return {
      totalTrades: 0, wins: 0, losses: 0, winRate: 0, totalPnlPct: 0,
      avgPnlPct: 0, maxWinPct: 0, maxLossPct: 0, avgHoldingDays: 0,
      maxDrawdownPct: 0, profitFactor: 0, calmarRatio: 0,
      stopLossCount: 0, takeProfitCount: 0, timeExitCount: 0,
    };
  }
  const wins   = trades.filter(t => t.pnlPct > 0).length;
  const losses = trades.filter(t => t.pnlPct <= 0).length;
  const totalPnl = parseFloat(trades.reduce((s, t) => s + t.pnlPct, 0).toFixed(2));

  let peak = 0, cum = 0, maxDD = 0;
  for (const t of trades) {
    cum += t.pnlPct;
    if (cum > peak) peak = cum;
    const dd = cum - peak;
    if (dd < maxDD) maxDD = dd;
  }
  const grossWins   = trades.filter(t => t.pnlPct > 0).reduce((s, t) => s + t.pnlPct, 0);
  const grossLosses = trades.filter(t => t.pnlPct < 0).reduce((s, t) => s + Math.abs(t.pnlPct), 0);
  const profitFactor = grossLosses > 0
    ? parseFloat((grossWins / grossLosses).toFixed(2))
    : grossWins > 0 ? 99.99 : 0;
  const calmarRatio = maxDD < 0
    ? parseFloat((totalPnl / Math.abs(maxDD)).toFixed(2))
    : totalPnl > 0 ? 99.99 : 0;

  return {
    totalTrades: trades.length, wins, losses,
    winRate:        parseFloat((wins / trades.length * 100).toFixed(1)),
    totalPnlPct:    totalPnl,
    avgPnlPct:      parseFloat((totalPnl / trades.length).toFixed(2)),
    maxWinPct:      parseFloat(Math.max(...trades.map(t => t.pnlPct)).toFixed(2)),
    maxLossPct:     parseFloat(Math.min(...trades.map(t => t.pnlPct)).toFixed(2)),
    avgHoldingDays: parseFloat((trades.reduce((s, t) => s + t.holdingDays, 0) / trades.length).toFixed(1)),
    maxDrawdownPct: parseFloat(maxDD.toFixed(2)),
    profitFactor, calmarRatio,
    stopLossCount:   trades.filter(t => t.exitReason === "Stop Loss").length,
    takeProfitCount: trades.filter(t => t.exitReason === "Take Profit").length,
    timeExitCount:   trades.filter(t => t.exitReason === "Time Exit").length,
  };
}

interface BarIndicators {
  ema20: number | null;
  ema50: number | null;
  volumeAvg20: number | null;
  macdHist: number | null;
}

function computeBarIndicators(closes: number[], volumes: number[]): BarIndicators[] {
  const n = closes.length;
  const e20 = btRollingEma(closes, 20);
  const e50 = btRollingEma(closes, 50);
  const e12 = btRollingEma(closes, 12);
  const e26 = btRollingEma(closes, 26);

  // Volume SMA20
  const volAvg: (number | null)[] = Array(n).fill(null);
  for (let i = 19; i < n; i++) {
    volAvg[i] = volumes.slice(i - 19, i + 1).reduce((a, b) => a + b, 0) / 20;
  }

  // MACD line = EMA12 - EMA26
  const macdLine: (number | null)[] = Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    if (e12[i] !== null && e26[i] !== null) macdLine[i] = e12[i]! - e26[i]!;
  }

  // Signal = EMA9 of macdLine
  const macdNonNull: { idx: number; val: number }[] = [];
  for (let i = 0; i < n; i++) {
    if (macdLine[i] !== null) macdNonNull.push({ idx: i, val: macdLine[i]! });
  }
  const signalArr: (number | null)[] = Array(n).fill(null);
  if (macdNonNull.length >= 9) {
    const k9 = 2 / 10;
    let s = macdNonNull.slice(0, 9).reduce((a, b) => a + b.val, 0) / 9;
    signalArr[macdNonNull[8].idx] = s;
    for (let j = 9; j < macdNonNull.length; j++) {
      s = macdNonNull[j].val * k9 + s * (1 - k9);
      signalArr[macdNonNull[j].idx] = s;
    }
  }

  return Array.from({ length: n }, (_, i) => ({
    ema20: e20[i],
    ema50: e50[i],
    volumeAvg20: volAvg[i],
    macdHist:
      macdLine[i] !== null && signalArr[i] !== null
        ? macdLine[i]! - signalArr[i]!
        : null,
  }));
}

// ─── Shared simulation core ────────────────────────────────────────────────────

type OHLCBar  = { date: string; open: number; high: number; low: number; close: number; volume: number };
type ExitReason = "Stop Loss" | "Take Profit" | "Time Exit";

interface BtTrade {
  symbol: string;
  entryDate: string; entryPrice: number;
  exitDate: string;  exitPrice: number;
  holdingDays: number; pnlPct: number;
  exitReason: ExitReason;
}
interface SimParams {
  symbol: string;
  lookbackDays: number; maxHoldingDays: number;
  stopLossPct?: number | null; takeProfitPct?: number | null;
  minVwapScore?: number; requireAboveVwap?: boolean;
  requireMtfFull?: boolean; requirePullback?: boolean; requireBuyFlow?: boolean;
}

function simulateBacktest(allBars: OHLCBar[], indArr: BarIndicators[], p: SimParams) {
  const lookbackStart = new Date();
  lookbackStart.setDate(lookbackStart.getDate() - p.lookbackDays);
  const lbStr = lookbackStart.toISOString().split("T")[0];

  const trades: BtTrade[] = [];
  let inTrade = false, entryBarIdx = -1, entryPrice = 0;

  for (let i = 50; i < allBars.length; i++) {
    const bar = allBars[i];
    const { ema20, ema50, volumeAvg20, macdHist } = indArr[i];

    if (inTrade) {
      const holdingDays = i - entryBarIdx;
      if (holdingDays === 0) continue;
      let exitPrice = bar.close, exitReason: ExitReason = "Time Exit", exited = false;

      if (!exited && p.stopLossPct != null) {
        const slP = entryPrice * (1 - p.stopLossPct / 100);
        if (bar.low <= slP) { exitPrice = parseFloat(Math.max(bar.open, slP).toFixed(2)); exitReason = "Stop Loss"; exited = true; }
      }
      if (!exited && p.takeProfitPct != null) {
        const tpP = entryPrice * (1 + p.takeProfitPct / 100);
        if (bar.high >= tpP) { exitPrice = parseFloat(tpP.toFixed(2)); exitReason = "Take Profit"; exited = true; }
      }
      if (!exited && holdingDays >= p.maxHoldingDays) { exitReason = "Time Exit"; exited = true; }

      if (exited) {
        trades.push({ symbol: p.symbol,
          entryDate: allBars[entryBarIdx].date, entryPrice: parseFloat(entryPrice.toFixed(2)),
          exitDate: bar.date, exitPrice, holdingDays,
          pnlPct: parseFloat(((exitPrice - entryPrice) / entryPrice * 100).toFixed(2)), exitReason });
        inTrade = false;
      }
      continue;
    }

    if (bar.date < lbStr) continue;
    if (ema20 === null || ema50 === null) continue;

    const aboveEma20 = bar.close > ema20, ema20AboveEma50 = ema20 > ema50;
    const nearEma20  = bar.close >= ema20 * 0.97 && bar.close <= ema20 * 1.05;
    const highVol    = volumeAvg20 !== null && bar.volume > volumeAvg20 * 1.2;
    const macdPos    = macdHist !== null && macdHist > 0;
    let score = 0;
    if (aboveEma20) score++; if (ema20AboveEma50) score++; if (bar.close > ema50) score++;
    if (highVol) score++;    if (macdPos) score++;          if (nearEma20) score++;

    let passes = true;
    if (p.minVwapScore     !== undefined && score < p.minVwapScore) passes = false;
    if (p.requireAboveVwap && !aboveEma20)      passes = false;
    if (p.requireMtfFull   && !ema20AboveEma50) passes = false;
    if (p.requirePullback  && !nearEma20)       passes = false;
    if (p.requireBuyFlow   && !highVol)         passes = false;

    if (passes && i + 1 < allBars.length) {
      inTrade = true; entryBarIdx = i + 1; entryPrice = allBars[i + 1].open;
    }
  }

  const wins   = trades.filter(t => t.pnlPct > 0).length;
  const losses = trades.filter(t => t.pnlPct <= 0).length;
  const totalPnl = parseFloat(trades.reduce((s, t) => s + t.pnlPct, 0).toFixed(2));

  // Max drawdown: worst peak-to-trough cumulative P&L decline
  let peak = 0, cumForDd = 0, maxDrawdown = 0;
  for (const t of trades) {
    cumForDd += t.pnlPct;
    if (cumForDd > peak) peak = cumForDd;
    const dd = cumForDd - peak;
    if (dd < maxDrawdown) maxDrawdown = dd;
  }

  // Profit factor: gross winning P&L / gross losing P&L
  const grossWins   = trades.filter(t => t.pnlPct > 0).reduce((s, t) => s + t.pnlPct, 0);
  const grossLosses = trades.filter(t => t.pnlPct < 0).reduce((s, t) => s + Math.abs(t.pnlPct), 0);
  const profitFactor = grossLosses > 0
    ? parseFloat((grossWins / grossLosses).toFixed(2))
    : grossWins > 0 ? 99.99 : 0;

  // ── Monte Carlo simulation ─────────────────────────────────────────────────
  // Shuffle the observed trade P&Ls 500 times to build a distribution of
  // possible equity paths, revealing how much luck played a role in ordering.
  const MC_ITERATIONS = 500;
  const RUIN_THRESHOLD = -20; // cumulative % at which we call it "ruin"

  function pctile(sorted: number[], p: number): number {
    const idx = (p / 100) * (sorted.length - 1);
    const lo = Math.floor(idx), hi = Math.ceil(idx);
    return parseFloat((sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)).toFixed(2));
  }

  type MCBand = { step: number; p5: number; p25: number; p50: number; p75: number; p95: number };
  let monteCarlo: {
    iterations: number;
    bands: MCBand[];
    finalP5: number; finalP25: number; finalP50: number; finalP75: number; finalP95: number;
    ruinPct: number;
  } | null = null;

  if (trades.length >= 3) {
    const pnls = trades.map(t => t.pnlPct);
    const n    = pnls.length;
    const stepMatrix: number[][] = Array.from({ length: n }, () => []);
    const allFinals: number[]    = [];
    let ruinCount = 0;

    for (let iter = 0; iter < MC_ITERATIONS; iter++) {
      // Fisher-Yates shuffle
      const arr = [...pnls];
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      let cum = 0;
      let hitRuin = false;
      for (let s = 0; s < n; s++) {
        cum += arr[s];
        stepMatrix[s].push(cum);
        if (cum <= RUIN_THRESHOLD) hitRuin = true;
      }
      allFinals.push(cum);
      if (hitRuin) ruinCount++;
    }

    const bands: MCBand[] = stepMatrix.map((vals, s) => {
      const sorted = [...vals].sort((a, b) => a - b);
      return { step: s + 1, p5: pctile(sorted, 5), p25: pctile(sorted, 25), p50: pctile(sorted, 50), p75: pctile(sorted, 75), p95: pctile(sorted, 95) };
    });

    const sortedFinals = [...allFinals].sort((a, b) => a - b);
    monteCarlo = {
      iterations: MC_ITERATIONS,
      bands,
      finalP5:  pctile(sortedFinals,  5),
      finalP25: pctile(sortedFinals, 25),
      finalP50: pctile(sortedFinals, 50),
      finalP75: pctile(sortedFinals, 75),
      finalP95: pctile(sortedFinals, 95),
      ruinPct: parseFloat((ruinCount / MC_ITERATIONS * 100).toFixed(1)),
    };
  }

  return {
    totalTrades: trades.length, wins, losses,
    winRate:         trades.length ? parseFloat((wins / trades.length * 100).toFixed(1)) : 0,
    totalPnlPct:     totalPnl,
    avgPnlPct:       trades.length ? parseFloat((totalPnl / trades.length).toFixed(2)) : 0,
    maxWinPct:       trades.length ? parseFloat(Math.max(...trades.map(t => t.pnlPct)).toFixed(2)) : 0,
    maxLossPct:      trades.length ? parseFloat(Math.min(...trades.map(t => t.pnlPct)).toFixed(2)) : 0,
    avgHoldingDays:  trades.length ? parseFloat((trades.reduce((s, t) => s + t.holdingDays, 0) / trades.length).toFixed(1)) : 0,
    maxDrawdownPct:  parseFloat(maxDrawdown.toFixed(2)),
    profitFactor,
    calmarRatio: maxDrawdown < 0
      ? parseFloat((totalPnl / Math.abs(maxDrawdown)).toFixed(2))
      : totalPnl > 0 ? 99.99 : 0,
    stopLossCount:   trades.filter(t => t.exitReason === "Stop Loss").length,
    takeProfitCount: trades.filter(t => t.exitReason === "Take Profit").length,
    timeExitCount:   trades.filter(t => t.exitReason === "Time Exit").length,
    trades: trades.slice(-60),
    monteCarlo,
  };
}

async function fetchAndIndex(symbol: string) {
  const allBars = await fetchHistoricalBars(`${symbol}.NS`, "1y");
  if (allBars.length < 60) return null;
  const indArr = computeBarIndicators(allBars.map(b => b.close), allBars.map(b => b.volume));
  return { allBars, indArr };
}

// POST /api/autotrade/backtest — single rule/symbol replay
const BacktestBodySchema = z.object({
  ruleId:           z.number().int().optional(),
  symbol:           z.string().min(1),
  lookbackDays:     z.number().int().min(10).max(365).default(90),
  maxHoldingDays:   z.number().int().min(1).max(60).default(10),
  stopLossPct:      z.number().min(0.1).max(50).nullable().optional(),
  takeProfitPct:    z.number().min(0.1).max(200).nullable().optional(),
  minVwapScore:     z.number().optional(),
  requireAboveVwap: z.boolean().optional(),
  requireMtfFull:   z.boolean().optional(),
  requirePullback:  z.boolean().optional(),
  requireBuyFlow:   z.boolean().optional(),
  walkForward:      z.boolean().optional(),
  wfSplit:          z.number().min(0.4).max(0.8).default(0.6).optional(),
});

router.post("/autotrade/backtest", async (req, res) => {
  const parsed = BacktestBodySchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Validation failed", details: parsed.error.issues }); return; }

  let { ruleId, symbol, lookbackDays, maxHoldingDays, stopLossPct, takeProfitPct,
        minVwapScore, requireAboveVwap, requireMtfFull, requirePullback, requireBuyFlow } = parsed.data;

  if (ruleId) {
    const [rule] = await db.select().from(autoTradeRulesTable).where(eq(autoTradeRulesTable.id, ruleId));
    if (rule) {
      const c = rule.conditions as Record<string, any>;
      if (minVwapScore     === undefined) minVwapScore     = c.minVwapScore;
      if (requireAboveVwap === undefined) requireAboveVwap = c.requireAboveVwap;
      if (requireMtfFull   === undefined) requireMtfFull   = c.requireMtfFull;
      if (requirePullback  === undefined) requirePullback  = c.requirePullback;
      if (requireBuyFlow   === undefined) requireBuyFlow   = c.requireBuyFlow;
      if (!stopLossPct)   stopLossPct   = rule.stopLossPct;
      if (!takeProfitPct) takeProfitPct = rule.takeProfitPct;
    }
  }

  const bars = await fetchAndIndex(symbol);
  if (!bars) {
    res.status(422).json({ error: `Insufficient price history for ${symbol}. Check the symbol is correct.` });
    return;
  }

  const stats = simulateBacktest(bars.allBars, bars.indArr, {
    symbol, lookbackDays, maxHoldingDays, stopLossPct, takeProfitPct,
    minVwapScore, requireAboveVwap, requireMtfFull, requirePullback, requireBuyFlow,
  });

  // ── Walk-Forward Analysis ────────────────────────────────────────────────
  let walkForwardData: Record<string, unknown> | null = null;
  if (parsed.data.walkForward && stats.trades.length >= 4) {
    const wfSplit = parsed.data.wfSplit ?? 0.6;
    const lbDate  = new Date();
    lbDate.setDate(lbDate.getDate() - lookbackDays);
    const cutoffMs  = lbDate.getTime() + (Date.now() - lbDate.getTime()) * wfSplit;
    const cutoffStr = new Date(cutoffMs).toISOString().split("T")[0];

    const isTrades  = stats.trades.filter(t => t.entryDate <= cutoffStr);
    const oosTrades = stats.trades.filter(t => t.entryDate >  cutoffStr);
    const isStats   = computeTradeStats(isTrades);
    const oosStats  = computeTradeStats(oosTrades);

    // Robustness score 0–100
    let robustness = 50;
    if (isStats.totalTrades > 0) {
      const wrDeg = isStats.winRate > 0
        ? (isStats.winRate - oosStats.winRate) / isStats.winRate
        : 0;
      const pnlSameSign = isStats.totalPnlPct > 0 && oosStats.totalPnlPct > 0;
      const pnlDeg = Math.abs(isStats.totalPnlPct) > 0
        ? Math.abs((isStats.totalPnlPct - oosStats.totalPnlPct) / isStats.totalPnlPct)
        : 1;

      robustness = Math.round(Math.max(0, Math.min(100,
        50
        + (pnlSameSign          ?  25 : -15)
        + (oosStats.totalPnlPct > 0 ?  10 : -10)
        + Math.max(-25, -wrDeg * 50)
        + Math.max(-20, -pnlDeg * 20)
        + (oosStats.calmarRatio > 1 ?  10 :   0)
        + (oosStats.totalTrades < 2 ? -15 :   0)
      )));
    }

    const periodStart = lbDate.toISOString().split("T")[0];
    const verdict =
      robustness >= 70 ? "Edge likely real" :
      robustness >= 50 ? "Partially robust — review conditions" :
      robustness >= 30 ? "Possible curve-fitting — use caution" :
                         "Strategy likely overfit to historical data";

    walkForwardData = {
      split:          wfSplit,
      cutoffDate:     cutoffStr,
      inSample:       { ...isStats, period: `${periodStart} → ${cutoffStr}` },
      outOfSample:    { ...oosStats, period: `${cutoffStr} → today` },
      robustnessScore: robustness,
      verdict,
    };
  }

  res.json({
    symbol, lookbackDays, maxHoldingDays,
    stopLossPct: stopLossPct ?? null, takeProfitPct: takeProfitPct ?? null,
    ...stats,
    walkForward: walkForwardData,
  });
});

// POST /api/autotrade/backtest/compare — run multiple rules on the same symbol and rank them
const CompareBodySchema = z.object({
  ruleIds:       z.array(z.number().int()).min(1).max(10),
  symbol:        z.string().min(1),
  lookbackDays:  z.number().int().min(10).max(365).default(90),
  maxHoldingDays: z.number().int().min(1).max(60).default(10),
  stopLossPct:   z.number().min(0.1).max(50).nullable().optional(),
  takeProfitPct: z.number().min(0.1).max(200).nullable().optional(),
});

router.post("/autotrade/backtest/compare", async (req, res) => {
  const parsed = CompareBodySchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Validation failed", details: parsed.error.issues }); return; }

  const { ruleIds, symbol, lookbackDays, maxHoldingDays, stopLossPct, takeProfitPct } = parsed.data;

  // Fetch bars ONCE — shared across all rules
  const bars = await fetchAndIndex(symbol);
  if (!bars) {
    res.status(422).json({ error: `Insufficient price history for ${symbol}. Check the symbol is correct.` });
    return;
  }

  const rules = await db.select().from(autoTradeRulesTable).where(inArray(autoTradeRulesTable.id, ruleIds));

  const results = rules.map(rule => {
    const c = rule.conditions as Record<string, any>;
    const stats = simulateBacktest(bars.allBars, bars.indArr, {
      symbol, lookbackDays, maxHoldingDays,
      stopLossPct:   stopLossPct   ?? rule.stopLossPct,
      takeProfitPct: takeProfitPct ?? rule.takeProfitPct,
      minVwapScore:     c.minVwapScore,
      requireAboveVwap: c.requireAboveVwap,
      requireMtfFull:   c.requireMtfFull,
      requirePullback:  c.requirePullback,
      requireBuyFlow:   c.requireBuyFlow,
    });
    return {
      ruleId: rule.id, ruleName: rule.name,
      stopLossPct:   stopLossPct   ?? rule.stopLossPct   ?? null,
      takeProfitPct: takeProfitPct ?? rule.takeProfitPct ?? null,
      conditions: rule.conditions,
      ...stats,
    };
  });

  results.sort((a, b) => b.totalPnlPct - a.totalPnlPct);
  res.json({
    symbol, lookbackDays, maxHoldingDays,
    results: results.map((r, i) => ({ ...r, rank: i + 1 })),
  });
});

// POST /api/autotrade/backtest/optimize — grid-search SL/TP/Holding, rank by OOS Calmar
const OptimizeBodySchema = z.object({
  symbol:           z.string().min(1),
  ruleId:           z.number().int().optional(),
  lookbackDays:     z.number().int().min(30).max(365).default(180),
  wfSplit:          z.number().min(0.4).max(0.8).default(0.6),
  optimizeBy:       z.enum(["oosCalmar","oosPnl","oosWinRate","calmar","pnl","robustness"]).default("oosCalmar"),
  topN:             z.number().int().min(5).max(50).default(25),
  minVwapScore:     z.number().optional(),
  requireAboveVwap: z.boolean().optional(),
  requireMtfFull:   z.boolean().optional(),
  requirePullback:  z.boolean().optional(),
  requireBuyFlow:   z.boolean().optional(),
});

router.post("/autotrade/backtest/optimize", async (req, res) => {
  const parsed = OptimizeBodySchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Validation failed", details: parsed.error.issues }); return; }

  let { symbol, ruleId, lookbackDays, wfSplit, optimizeBy, topN,
        minVwapScore, requireAboveVwap, requireMtfFull, requirePullback, requireBuyFlow } = parsed.data;

  if (ruleId) {
    const [rule] = await db.select().from(autoTradeRulesTable).where(eq(autoTradeRulesTable.id, ruleId));
    if (rule) {
      const c = rule.conditions as Record<string, any>;
      if (minVwapScore     === undefined) minVwapScore     = c.minVwapScore;
      if (requireAboveVwap === undefined) requireAboveVwap = c.requireAboveVwap;
      if (requireMtfFull   === undefined) requireMtfFull   = c.requireMtfFull;
      if (requirePullback  === undefined) requirePullback  = c.requirePullback;
      if (requireBuyFlow   === undefined) requireBuyFlow   = c.requireBuyFlow;
    }
  }

  const bars = await fetchAndIndex(symbol);
  if (!bars) {
    res.status(422).json({ error: `Insufficient price history for ${symbol}. Check the symbol is correct.` });
    return;
  }

  // Pre-compute WF cutoff date
  const lbDate = new Date();
  lbDate.setDate(lbDate.getDate() - lookbackDays);
  const cutoffMs  = lbDate.getTime() + (Date.now() - lbDate.getTime()) * wfSplit;
  const cutoffStr = new Date(cutoffMs).toISOString().split("T")[0];

  const SL_GRID   = [null, 1.5, 2, 3, 5, 8]   as (number | null)[];
  const TP_GRID   = [null, 3,   5, 8, 12, 20]  as (number | null)[];
  const HOLD_GRID = [5, 10, 15] as number[];
  const totalCombinations = SL_GRID.length * TP_GRID.length * HOLD_GRID.length;

  const candidates: Record<string, unknown>[] = [];

  for (const slPct of SL_GRID) {
    for (const tpPct of TP_GRID) {
      for (const maxHoldingDays of HOLD_GRID) {
        const stats = simulateBacktest(bars.allBars, bars.indArr, {
          symbol, lookbackDays, maxHoldingDays,
          stopLossPct: slPct, takeProfitPct: tpPct,
          minVwapScore, requireAboveVwap, requireMtfFull, requirePullback, requireBuyFlow,
        });

        if (stats.totalTrades === 0) continue;

        let oosWinRate: number | null      = null;
        let oosPnlPct:  number | null      = null;
        let oosCalmarRatio: number | null  = null;
        let robustnessScore: number | null = null;
        let verdict: string | null         = null;

        if (stats.trades.length >= 4) {
          const isTrades  = stats.trades.filter(t => t.entryDate <= cutoffStr);
          const oosTrades = stats.trades.filter(t => t.entryDate >  cutoffStr);
          const isStats   = computeTradeStats(isTrades);
          const oosStats  = computeTradeStats(oosTrades);

          oosWinRate     = oosStats.winRate;
          oosPnlPct      = oosStats.totalPnlPct;
          oosCalmarRatio = oosStats.calmarRatio;

          let rob = 50;
          if (isStats.totalTrades > 0) {
            const wrDeg       = isStats.winRate > 0 ? (isStats.winRate - oosStats.winRate) / isStats.winRate : 0;
            const pnlSameSign = isStats.totalPnlPct > 0 && oosStats.totalPnlPct > 0;
            const pnlDeg      = Math.abs(isStats.totalPnlPct) > 0
              ? Math.abs((isStats.totalPnlPct - oosStats.totalPnlPct) / isStats.totalPnlPct) : 1;
            rob = Math.round(Math.max(0, Math.min(100,
              50
              + (pnlSameSign              ?  25 : -15)
              + (oosStats.totalPnlPct > 0 ?  10 : -10)
              + Math.max(-25, -wrDeg * 50)
              + Math.max(-20, -pnlDeg * 20)
              + (oosStats.calmarRatio > 1 ?  10 :   0)
              + (oosStats.totalTrades < 2 ? -15 :   0)
            )));
          }
          robustnessScore = rob;
          verdict = rob >= 70 ? "Edge likely real" : rob >= 50 ? "Partially robust" : rob >= 30 ? "Possible curve-fit" : "Likely overfit";
        }

        const score =
          optimizeBy === "oosCalmar"  ? (oosCalmarRatio  ?? -999) :
          optimizeBy === "oosPnl"     ? (oosPnlPct       ?? -999) :
          optimizeBy === "oosWinRate" ? (oosWinRate       ?? -999) :
          optimizeBy === "calmar"     ? stats.calmarRatio           :
          optimizeBy === "pnl"        ? stats.totalPnlPct           :
          optimizeBy === "robustness" ? (robustnessScore  ?? -999)  :
          (oosCalmarRatio ?? -999);

        candidates.push({
          slPct, tpPct, holdingDays: maxHoldingDays,
          totalTrades: stats.totalTrades, winRate: stats.winRate,
          totalPnlPct: stats.totalPnlPct, calmarRatio: stats.calmarRatio,
          profitFactor: stats.profitFactor, maxDrawdownPct: stats.maxDrawdownPct,
          oosWinRate, oosPnlPct, oosCalmarRatio, robustnessScore, verdict, score,
        });
      }
    }
  }

  candidates.sort((a, b) => (b.score as number) - (a.score as number));
  res.json({ symbol, lookbackDays, wfSplit, optimizeBy, totalCombinations, candidates: candidates.slice(0, topN) });
});

// GET /api/autotrade/quote?symbol=RELIANCE — latest close price for position sizing
router.get("/autotrade/quote", async (req, res) => {
  refreshStaleStocks().catch(() => {});
  const parsed = z.string().min(1).safeParse(req.query.symbol);
  if (!parsed.success) { res.status(400).json({ error: "symbol required" }); return; }
  try {
    const bars = await fetchHistoricalBars(`${parsed.data}.NS`, "1mo");
    if (!bars.length) { res.status(404).json({ error: "No price data found" }); return; }
    const latest = bars[bars.length - 1];
    res.json({ symbol: parsed.data, price: latest.close, date: latest.date });
  } catch (err: any) {
    logger.error({ err, symbol: parsed.data }, "autotrade/quote error");
    res.status(500).json({ error: err.message });
  }
});

export default router;
