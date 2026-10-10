import { Router } from "express";
import {
  getShoonyaStatus, shoonyaLogin, getRestQuote, subscribeLive,
  placeOrder, modifyOrder, cancelOrder, getOrderBook, getPositions, getFunds,
  type PlaceOrderParams,
} from "../lib/shoonya.js";
import { z } from "zod/v4";
import { refreshStaleStocks } from "../lib/dataRefresher.js";
import {
  getCachedFyersQuote,
  getFyersQuote,
  getFyersStatus,
  refreshFyersQuoteSnapshot,
  subscribeFyersLive,
} from "../lib/fyers.js";

const router = Router();

// GET /api/live/status
router.get("/live/status", (_req, res) => {
  refreshStaleStocks().catch(() => {});
  res.json({ ...getShoonyaStatus(), fyers: getFyersStatus() });
});

// POST /api/live/connect  — re-trigger login (e.g. from UI)
router.post("/live/connect", async (_req, res) => {
  const result = await shoonyaLogin();
  res.json(result);
});

// GET /api/live/quote/:symbol  — single REST quote (one-shot)
router.get("/live/quote/:symbol", async (req, res) => {
  refreshStaleStocks().catch(() => {});
  const symbol = (req.params.symbol ?? "").toUpperCase();
  const fyersStatus = getFyersStatus();
  if (fyersStatus.configured) {
    if (!fyersStatus.authorized) {
      res.status(503).json({ error: "FYERS authorization expired; reconnect to resume live quotes" });
      return;
    }
    await refreshFyersQuoteSnapshot([symbol]);
    const fyersQuote = getFyersQuote(symbol) ?? getCachedFyersQuote(symbol);
    if (!fyersQuote) {
      res.status(503).json({ error: "Waiting for a FYERS quote for this symbol" });
      return;
    }
    res.json({
      ...fyersQuote,
      provider: "fyers",
      isLive: Boolean(getFyersQuote(symbol)),
    });
    return;
  }

  const quote = await getRestQuote(symbol);
  if (!quote) {
    res.status(503).json({ error: "Quote unavailable — check the configured market-data connection" });
    return;
  }
  res.json(quote);
});

// GET /api/live/stream?symbols=TCS,INFY  — SSE live price feed
router.get("/live/stream", async (req, res) => {
  refreshStaleStocks().catch(() => {});
  const raw = (req.query.symbols as string) ?? "";
  const symbols = raw.split(",").map(s => s.trim().toUpperCase()).filter(Boolean);

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const send = (data: unknown) => {
    try { res.write(`data: ${JSON.stringify(data)}\n\n`); } catch { /* client gone */ }
  };

  // Immediately send current connection status
  send({ type: "status", fyers: getFyersStatus(), shoonya: getShoonyaStatus() });

  const unsubFns: (() => void)[] = [];
  const fyersStatus = getFyersStatus();
  const useFyers = fyersStatus.configured;
  const shoonyaConnected = getShoonyaStatus().connected;

  for (const sym of symbols) {
    if (useFyers && fyersStatus.authorized) {
      const fyersUnsub = subscribeFyersLive(sym, (quote) => {
        send({ type: "quote", provider: "fyers", ...quote });
      });
      if (fyersUnsub) unsubFns.push(fyersUnsub);
    }
    if (!useFyers && shoonyaConnected) {
      const shoonyaUnsub = await subscribeLive(sym, (quote) => {
        send({ type: "quote", provider: "shoonya", ...quote });
      });
      unsubFns.push(shoonyaUnsub);
    }
  }

  // Keepalive ping every 15 s
  const ping = setInterval(() => {
    try { res.write(":ping\n\n"); } catch { clearInterval(ping); }
  }, 15_000);

  req.on("close", () => {
    clearInterval(ping);
    unsubFns.forEach(fn => fn());
  });
});

// ─── Order placement routes ───────────────────────────────────────────────────

const PlaceOrderBody = z.object({
  symbol: z.string().min(1),
  exchange: z.string().default("NSE"),
  transactionType: z.enum(["B", "S"]),
  quantity: z.number().int().positive(),
  price: z.number(),
  triggerPrice: z.number().optional(),
  product: z.enum(["C", "M", "H"]),
  priceType: z.enum(["LMT", "MKT", "SL-LMT", "SL-MKT"]),
  retention: z.enum(["DAY", "IOC"]).default("DAY"),
  remarks: z.string().optional(),
});

// POST /api/live/order — place a new order
router.post("/live/order", async (req, res) => {
  const parsed = PlaceOrderBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid body", issues: parsed.error.issues });
    return;
  }
  const result = await placeOrder(parsed.data as PlaceOrderParams);
  if (!result.ok) { res.status(503).json({ error: result.error }); return; }
  res.json({ ok: true, orderId: result.orderId });
});

// PUT /api/live/order/:orderId — modify order
router.put("/live/order/:orderId", async (req, res) => {
  const { orderId } = req.params;
  const parsed = PlaceOrderBody.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid body" });
    return;
  }
  const result = await modifyOrder(orderId, parsed.data as Partial<PlaceOrderParams>);
  if (!result.ok) { res.status(503).json({ error: result.error }); return; }
  res.json({ ok: true });
});

// DELETE /api/live/order/:orderId — cancel order
router.delete("/live/order/:orderId", async (req, res) => {
  const { orderId } = req.params;
  const result = await cancelOrder(orderId);
  if (!result.ok) { res.status(503).json({ error: result.error }); return; }
  res.json({ ok: true });
});

// GET /api/live/orders — order book
router.get("/live/orders", async (_req, res) => {
  refreshStaleStocks().catch(() => {});
  const result = await getOrderBook();
  if (!result.ok) { res.status(503).json({ error: result.error }); return; }
  res.json({ orders: result.orders ?? [] });
});

// GET /api/live/positions — position book
router.get("/live/positions", async (_req, res) => {
  refreshStaleStocks().catch(() => {});
  const result = await getPositions();
  if (!result.ok) { res.status(503).json({ error: result.error }); return; }
  res.json({ positions: result.positions ?? [] });
});

// GET /api/live/funds — available margin/funds
router.get("/live/funds", async (_req, res) => {
  refreshStaleStocks().catch(() => {});
  const result = await getFunds();
  if (!result.ok) { res.status(503).json({ error: result.error }); return; }
  res.json(result.funds);
});

export default router;

