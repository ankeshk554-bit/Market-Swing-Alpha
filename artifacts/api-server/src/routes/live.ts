import { Router } from "express";
import { getShoonyaStatus, shoonyaLogin, getRestQuote, subscribeLive } from "../lib/shoonya.js";

const router = Router();

// GET /api/live/status
router.get("/live/status", (_req, res) => {
  res.json(getShoonyaStatus());
});

// POST /api/live/connect  — re-trigger login (e.g. from UI)
router.post("/live/connect", async (_req, res) => {
  const result = await shoonyaLogin();
  res.json(result);
});

// GET /api/live/quote/:symbol  — single REST quote (one-shot)
router.get("/live/quote/:symbol", async (req, res) => {
  const symbol = (req.params.symbol ?? "").toUpperCase();
  const quote = await getRestQuote(symbol);
  if (!quote) {
    res.status(503).json({ error: "Quote unavailable — check Shoonya connection" });
    return;
  }
  res.json(quote);
});

// GET /api/live/stream?symbols=TCS,INFY  — SSE live price feed
router.get("/live/stream", async (req, res) => {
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
  send({ type: "status", ...getShoonyaStatus() });

  const unsubFns: (() => void)[] = [];

  for (const sym of symbols) {
    const unsub = await subscribeLive(sym, (quote) => {
      send({ type: "quote", ...quote });
    });
    unsubFns.push(unsub);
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

export default router;
