import { Router } from "express";
import { STOCK_UNIVERSE } from "../lib/stockUniverse.js";
import { searchScrip, getShoonyaStatus } from "../lib/shoonya.js";
import { refreshStaleStocks } from "../lib/dataRefresher.js";

const router = Router();

interface SearchResult {
  symbol: string;
  name: string;
  sector?: string;
  exchange: string;
  inUniverse: boolean;
  instname?: string;
}

// GET /api/search?q=tcs&limit=15
router.get("/search", async (req, res) => {
  refreshStaleStocks().catch(() => {});
  const q = ((req.query.q as string) ?? "").trim().toUpperCase();
  const limit = Math.min(parseInt((req.query.limit as string) ?? "15"), 30);

  if (!q || q.length < 1) {
    res.json({ results: [], source: "local" });
    return;
  }

  // 1. Search local universe first
  const localMatches: SearchResult[] = STOCK_UNIVERSE
    .filter(s =>
      s.symbol.includes(q) ||
      s.name.toUpperCase().includes(q) ||
      (s.sector ?? "").toUpperCase().includes(q)
    )
    .map(s => ({
      symbol: s.symbol,
      name: s.name,
      sector: s.sector,
      exchange: s.exchange ?? "NSE",
      inUniverse: true,
    }))
    .slice(0, limit);

  // 2. If Shoonya connected, also search broker universe for additional results
  const status = getShoonyaStatus();
  let brokerResults: SearchResult[] = [];
  if (status.connected && q.length >= 2) {
    try {
      const raw = await searchScrip(q, "NSE");
      const localSymbols = new Set(localMatches.map(r => r.symbol));
      brokerResults = raw
        .filter(r => !localSymbols.has(r.tsym.replace(/-EQ$/, "")))
        .filter(r => !r.instname || ["EQ", ""].includes(r.instname))
        .map(r => ({
          symbol: r.tsym.replace(/-EQ$/, ""),
          name: r.cname ?? r.tsym,
          exchange: r.exch ?? "NSE",
          inUniverse: false,
          instname: r.instname,
        }))
        .slice(0, limit - localMatches.length);
    } catch { /* ignore */ }
  }

  const results = [...localMatches, ...brokerResults].slice(0, limit);
  res.json({
    results,
    source: status.connected ? "local+shoonya" : "local",
    query: q,
  });
});

export default router;
