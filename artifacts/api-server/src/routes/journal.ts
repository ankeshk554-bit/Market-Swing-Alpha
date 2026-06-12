import { Router } from "express";
import { db } from "@workspace/db";
import { tradeJournalTable } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import { z } from "zod/v4";
import { refreshStaleStocks } from "../lib/dataRefresher.js";

const router = Router();

const CreateJournalEntry = z.object({
  symbol: z.string().min(1),
  name: z.string().default(""),
  direction: z.enum(["BUY", "SELL"]),
  setup: z.string().default("Manual"),
  entryPrice: z.number().positive(),
  quantity: z.int().positive(),
  targetPrice: z.number().positive().optional(),
  stopLoss: z.number().positive().optional(),
  notes: z.string().optional(),
  shoonyaOrderId: z.string().optional(),
});

const UpdateJournalEntry = z.object({
  exitPrice: z.number().positive().optional(),
  status: z.enum(["OPEN", "CLOSED", "CANCELLED"]).optional(),
  notes: z.string().optional(),
  targetPrice: z.number().positive().optional(),
  stopLoss: z.number().positive().optional(),
});

// GET /api/journal  — list all entries
router.get("/journal", async (req, res) => {
  refreshStaleStocks().catch(() => {});
  const entries = await db
    .select()
    .from(tradeJournalTable)
    .orderBy(desc(tradeJournalTable.createdAt));
  res.json(entries);
});

// POST /api/journal  — create entry
router.post("/journal", async (req, res) => {
  const parsed = CreateJournalEntry.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid body", issues: parsed.error.issues });
    return;
  }
  const data = parsed.data;
  const [entry] = await db.insert(tradeJournalTable).values({
    symbol: data.symbol.toUpperCase(),
    name: data.name,
    direction: data.direction,
    setup: data.setup,
    entryPrice: data.entryPrice,
    quantity: data.quantity,
    targetPrice: data.targetPrice ?? null,
    stopLoss: data.stopLoss ?? null,
    notes: data.notes ?? null,
    shoonyaOrderId: data.shoonyaOrderId ?? null,
    status: "OPEN",
  }).returning();
  res.status(201).json(entry);
});

// PATCH /api/journal/:id  — update entry (close/update)
router.patch("/journal/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  const parsed = UpdateJournalEntry.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid body", issues: parsed.error.issues });
    return;
  }

  const [existing] = await db.select().from(tradeJournalTable).where(eq(tradeJournalTable.id, id));
  if (!existing) { res.status(404).json({ error: "Entry not found" }); return; }

  const updates: Partial<typeof existing> = { ...parsed.data };

  // Auto-compute P&L on close
  if (parsed.data.exitPrice && parsed.data.status === "CLOSED") {
    const dir = existing.direction === "BUY" ? 1 : -1;
    const pnl = dir * (parsed.data.exitPrice - existing.entryPrice) * existing.quantity;
    const pnlPct = dir * ((parsed.data.exitPrice - existing.entryPrice) / existing.entryPrice) * 100;
    (updates as any).pnl = pnl;
    (updates as any).pnlPct = pnlPct;
    (updates as any).exitedAt = new Date();
  }

  const [updated] = await db
    .update(tradeJournalTable)
    .set(updates as any)
    .where(eq(tradeJournalTable.id, id))
    .returning();
  res.json(updated);
});

// DELETE /api/journal/:id
router.delete("/journal/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  await db.delete(tradeJournalTable).where(eq(tradeJournalTable.id, id));
  res.json({ ok: true });
});

export default router;
