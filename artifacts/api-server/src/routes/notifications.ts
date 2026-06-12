import { Router } from "express";
import { v4 as uuidv4 } from "uuid";
import { addSseClient, removeSseClient } from "../lib/sseManager.js";
import { getMarketStatus, getLastRefreshAt, getLastQuoteRefreshAt } from "../lib/scheduler.js";

const router = Router();

router.get("/notifications/stream", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const clientId = uuidv4();
  addSseClient(clientId, res);

  // Send initial state immediately
  const status = getMarketStatus();
  const lastRefreshAt = getLastRefreshAt();
  const initData = JSON.stringify({
    ...status,
    lastRefreshAt: lastRefreshAt?.toISOString() ?? null,
    timestamp: new Date().toISOString(),
  });
  res.write(`event: init\ndata: ${initData}\n\n`);

  req.on("close", () => {
    removeSseClient(clientId);
  });
});

router.get("/notifications/status", (req, res) => {
  const status = getMarketStatus();
  const lastRefreshAt = getLastRefreshAt();
  res.json({
    ...status,
    lastRefreshAt: lastRefreshAt?.toISOString() ?? null,
  });
});

export default router;
