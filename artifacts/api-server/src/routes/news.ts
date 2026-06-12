import { Router } from "express";
import { fetchNewsForSymbol, fetchMarketNews } from "../lib/newsFetcher.js";
import { aggregateSentiment } from "../lib/sentimentScorer.js";
import { refreshStaleStocks } from "../lib/dataRefresher.js";

const router = Router();

// GET /api/news  — market-wide news feed
router.get("/news", async (_req, res) => {
  refreshStaleStocks().catch(() => {});
  const articles = await fetchMarketNews(30);
  const scores = articles.map(a => a.sentiment.score);
  const aggregate = aggregateSentiment(scores);

  res.json({ articles, aggregate, fetchedAt: new Date().toISOString() });
});

// GET /api/news/:symbol  — stock-specific news + sentiment
router.get("/news/:symbol", async (req, res) => {
  refreshStaleStocks().catch(() => {});
  const { symbol } = req.params;
  if (!symbol) { res.status(400).json({ error: "Symbol required" }); return; }

  const articles = await fetchNewsForSymbol(symbol.toUpperCase(), 20);
  const scores = articles.map(a => a.sentiment.score);
  const aggregate = aggregateSentiment(scores);

  res.json({
    symbol: symbol.toUpperCase(),
    articles,
    aggregate,
    fetchedAt: new Date().toISOString(),
  });
});

export default router;
