import { Router } from "express";
import { db, priceAlertsTable, stocksTable } from "@workspace/db";
import { eq, and, desc } from "drizzle-orm";
import { STOCK_UNIVERSE } from "../lib/stockUniverse.js";
import { getOrFetchStock, refreshStaleStocks } from "../lib/dataRefresher.js";

const router = Router();

// GET /api/alerts
router.get("/alerts", async (req, res) => {
  refreshStaleStocks().catch(() => {});
  const { active } = req.query;
  const rows = await db
    .select()
    .from(priceAlertsTable)
    .where(active === "true" ? eq(priceAlertsTable.active, true) : undefined)
    .orderBy(desc(priceAlertsTable.createdAt));

  // Enrich with current price
  const enriched = await Promise.all(
    rows.map(async alert => {
      const stock = await db.select({ currentPrice: stocksTable.currentPrice })
        .from(stocksTable).where(eq(stocksTable.symbol, alert.symbol)).limit(1);
      const currentPrice = stock[0]?.currentPrice ?? null;
      const distance = currentPrice && alert.targetPrice
        ? ((alert.targetPrice - currentPrice) / currentPrice) * 100
        : null;
      return {
        ...alert,
        createdAt: alert.createdAt.toISOString(),
        triggeredAt: alert.triggeredAt?.toISOString() ?? null,
        currentPrice,
        distancePct: distance ? parseFloat(distance.toFixed(2)) : null,
      };
    })
  );

  res.json({ alerts: enriched, total: enriched.length });
});

// POST /api/alerts
router.post("/alerts", async (req, res) => {
  const { symbol, targetPrice, condition, notes } = req.body as {
    symbol?: string;
    targetPrice?: number;
    condition?: string;
    notes?: string;
  };

  if (!symbol || typeof symbol !== "string") {
    res.status(400).json({ error: "symbol is required" }); return;
  }
  if (!targetPrice || typeof targetPrice !== "number" || targetPrice <= 0) {
    res.status(400).json({ error: "targetPrice must be a positive number" }); return;
  }
  if (condition !== "ABOVE" && condition !== "BELOW") {
    res.status(400).json({ error: "condition must be ABOVE or BELOW" }); return;
  }
  const body = { symbol, targetPrice, condition, notes } as { symbol: string; targetPrice: number; condition: "ABOVE" | "BELOW"; notes?: string };

  const stockInfo = STOCK_UNIVERSE.find(s =>
    s.symbol.toLowerCase() === body.symbol.toLowerCase()
  );
  if (!stockInfo) {
    res.status(400).json({ error: `Symbol ${body.symbol} not found in universe` });
    return;
  }

  const stock = await getOrFetchStock(stockInfo.symbol);
  const currentPrice = stock?.currentPrice ?? null;

  // Validate condition makes sense
  if (currentPrice) {
    if (body.condition === "ABOVE" && body.targetPrice <= currentPrice) {
      res.status(400).json({ error: `Target ₹${body.targetPrice} must be above current price ₹${currentPrice.toFixed(2)} for ABOVE condition` });
      return;
    }
    if (body.condition === "BELOW" && body.targetPrice >= currentPrice) {
      res.status(400).json({ error: `Target ₹${body.targetPrice} must be below current price ₹${currentPrice.toFixed(2)} for BELOW condition` });
      return;
    }
  }

  const [alert] = await db.insert(priceAlertsTable).values({
    symbol: stockInfo.symbol,
    name: stockInfo.name,
    targetPrice: body.targetPrice,
    condition: body.condition,
    notes: body.notes ?? null,
    active: true,
    triggered: false,
  }).returning();

  res.status(201).json({
    ...alert,
    createdAt: alert.createdAt.toISOString(),
    triggeredAt: null,
    currentPrice,
    distancePct: currentPrice
      ? parseFloat((((body.targetPrice - currentPrice) / currentPrice) * 100).toFixed(2))
      : null,
  });
});

// DELETE /api/alerts/:id
router.delete("/alerts/:id", async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  await db.delete(priceAlertsTable).where(eq(priceAlertsTable.id, id));
  res.status(204).send();
});

// PATCH /api/alerts/:id  — edit target price / condition
router.patch("/alerts/:id", async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  const { targetPrice, condition } = req.body as {
    targetPrice?: number;
    condition?: string;
  };

  if (targetPrice !== undefined && (typeof targetPrice !== "number" || targetPrice <= 0)) {
    res.status(400).json({ error: "targetPrice must be a positive number" }); return;
  }
  if (condition !== undefined && condition !== "ABOVE" && condition !== "BELOW") {
    res.status(400).json({ error: "condition must be ABOVE or BELOW" }); return;
  }

  const updates: Record<string, unknown> = {};
  if (targetPrice !== undefined) updates.targetPrice = targetPrice;
  if (condition   !== undefined) updates.condition   = condition;

  if (Object.keys(updates).length === 0) {
    res.status(400).json({ error: "Nothing to update" }); return;
  }

  const [updated] = await db
    .update(priceAlertsTable)
    .set(updates)
    .where(eq(priceAlertsTable.id, id))
    .returning();

  if (!updated) { res.status(404).json({ error: "Alert not found" }); return; }

  res.json({
    ...updated,
    createdAt: updated.createdAt.toISOString(),
    triggeredAt: updated.triggeredAt?.toISOString() ?? null,
  });
});

// PATCH /api/alerts/:id/deactivate
router.patch("/alerts/:id/deactivate", async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const [updated] = await db
    .update(priceAlertsTable)
    .set({ active: false })
    .where(eq(priceAlertsTable.id, id))
    .returning();
  if (!updated) { res.status(404).json({ error: "Alert not found" }); return; }
  res.json({ ...updated, createdAt: updated.createdAt.toISOString(), triggeredAt: updated.triggeredAt?.toISOString() ?? null });
});

export default router;
