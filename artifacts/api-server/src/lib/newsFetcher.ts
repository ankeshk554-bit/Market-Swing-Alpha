import YahooFinance from "yahoo-finance2";
import { STOCK_UNIVERSE } from "./stockUniverse.js";
import { scoreHeadline } from "./sentimentScorer.js";
import { logger } from "./logger.js";

const yahooFinance = new YahooFinance();

export interface NewsArticle {
  uuid: string;
  title: string;
  publisher: string;
  link: string;
  summary?: string;
  publishedAt: string;   // ISO string
  relatedTickers: string[];
  sentiment: {
    score: number;
    label: "BULLISH" | "BEARISH" | "NEUTRAL";
    strength: "STRONG" | "MODERATE" | "WEAK";
    matchedBullish: string[];
    matchedBearish: string[];
  };
}

// Simple in-memory cache: symbol -> { articles, fetchedAt }
const newsCache = new Map<string, { articles: NewsArticle[]; fetchedAt: number }>();
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 min

export async function fetchNewsForSymbol(nseSymbol: string, limit = 15): Promise<NewsArticle[]> {
  const cached = newsCache.get(nseSymbol);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.articles;
  }

  const stockInfo = STOCK_UNIVERSE.find(s => s.symbol === nseSymbol);
  const yahooSymbol = stockInfo?.yahooSymbol ?? `${nseSymbol}.NS`;
  const companyName = stockInfo?.name ?? nseSymbol;

  try {
    // Yahoo Finance search returns news items
    const result = await yahooFinance.search(yahooSymbol, {
      newsCount: limit,
      quotesCount: 0,
    });

    const rawNews = (result as any).news ?? [];

    // Also search by company name to get more results
    let nameNews: any[] = [];
    if (rawNews.length < 5) {
      try {
        const nameResult = await yahooFinance.search(companyName, {
          newsCount: limit,
          quotesCount: 0,
        });
        nameNews = (nameResult as any).news ?? [];
      } catch { /* ignore */ }
    }

    // Merge and deduplicate by uuid
    const seen = new Set<string>();
    const merged = [...rawNews, ...nameNews].filter(n => {
      if (seen.has(n.uuid)) return false;
      seen.add(n.uuid);
      return true;
    });

    // Relevance filter: only keep articles that are actually about this stock
    const nameWords = companyName
      .toLowerCase()
      .split(/\s+/)
      .filter(w => w.length >= 4 && !["limited", "india", "corp", "bank", "industries"].includes(w));
    const nseSymLow = nseSymbol.toLowerCase();
    const yahooSymLow = yahooSymbol.toLowerCase();

    const isRelevant = (item: any): boolean => {
      const title = (item.title ?? "").toLowerCase();
      const tickers: string[] = (item.relatedTickers ?? []).map((t: string) => t.toLowerCase());
      // Check relatedTickers includes the stock
      if (tickers.some(t => t.includes(nseSymLow) || t === yahooSymLow)) return true;
      // Check title contains NSE symbol
      if (title.includes(nseSymLow) || title.includes(yahooSymLow.replace(".ns", ""))) return true;
      // Check title contains distinctive company name words
      if (nameWords.some(w => title.includes(w))) return true;
      return false;
    };

    const relevant = merged.filter(isRelevant);
    const finalList = relevant.length > 0 ? relevant : [];

    const articles: NewsArticle[] = finalList.slice(0, limit).map((item: any) => {
      const sentiment = scoreHeadline(item.title ?? "");
      // providerPublishTime in yahoo-finance2 v3 is a Date object; v2 was a Unix timestamp number
      let publishedAt: string;
      try {
        const pt = item.providerPublishTime;
        if (pt instanceof Date) {
          publishedAt = pt.toISOString();
        } else if (typeof pt === "number" && pt > 0) {
          // Could be seconds (< 2e10) or ms (>= 2e10)
          publishedAt = new Date(pt < 2e10 ? pt * 1000 : pt).toISOString();
        } else {
          publishedAt = new Date().toISOString();
        }
      } catch {
        publishedAt = new Date().toISOString();
      }
      return {
        uuid: item.uuid ?? Math.random().toString(36).slice(2),
        title: item.title ?? "Untitled",
        publisher: item.publisher ?? "Unknown",
        link: item.link ?? "#",
        summary: item.summary ?? item.content ?? item.description ?? undefined,
        publishedAt,
        relatedTickers: (item.relatedTickers ?? []).map((t: string) => t.replace(".NS", "").replace(".BO", "")),
        sentiment,
      };
    });

    // Sort newest first
    articles.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());

    newsCache.set(nseSymbol, { articles, fetchedAt: Date.now() });
    return articles;
  } catch (err) {
    logger.warn({ nseSymbol, err }, "Failed to fetch news");
    return [];
  }
}

export async function fetchMarketNews(limit = 30): Promise<NewsArticle[]> {
  const cacheKey = "__MARKET__";
  const cached = newsCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.articles;
  }

  // Fetch news for a mix of Indian market indices and reputable sources
  const queries = [
    "NIFTY 50",
    "SENSEX",
    "NSE India",
    "BSE India",
    "Indian stock market",
    "Business Standard markets",
    "Economic Times markets",
    "Moneycontrol markets",
    "LiveMint markets",
    "The Hindu business",
  ];
  const seen = new Set<string>();
  const all: NewsArticle[] = [];

  for (const q of queries) {
    try {
      const result = await yahooFinance.search(q, { newsCount: 10, quotesCount: 0 });
      const items = (result as any).news ?? [];
      for (const item of items) {
        if (seen.has(item.uuid)) continue;
        seen.add(item.uuid);
        const sentiment = scoreHeadline(item.title ?? "");
        let publishedAt: string;
        try {
          const pt = item.providerPublishTime;
          if (pt instanceof Date) {
            publishedAt = pt.toISOString();
          } else if (typeof pt === "number" && pt > 0) {
            publishedAt = new Date(pt < 2e10 ? pt * 1000 : pt).toISOString();
          } else {
            publishedAt = new Date().toISOString();
          }
        } catch {
          publishedAt = new Date().toISOString();
        }
        all.push({
          uuid: item.uuid ?? Math.random().toString(36).slice(2),
          title: item.title ?? "Untitled",
          publisher: item.publisher ?? "Unknown",
          link: item.link ?? "#",
          summary: item.summary ?? item.content ?? item.description ?? undefined,
          publishedAt,
          relatedTickers: (item.relatedTickers ?? []).map((t: string) => t.replace(".NS", "").replace(".BO", "")),
          sentiment,
        });
      }
    } catch { /* ignore individual query failures */ }
  }

  all.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
  const articles = all.slice(0, limit);
  newsCache.set(cacheKey, { articles, fetchedAt: Date.now() });
  return articles;
}
