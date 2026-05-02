import YahooFinance from "yahoo-finance2";
import type { OHLCVBar } from "./indicators.js";
import { logger } from "./logger.js";

const yahooFinance = new YahooFinance();

export interface YahooQuote {
  symbol: string;
  regularMarketPrice: number;
  regularMarketChange: number;
  regularMarketChangePercent: number;
  regularMarketVolume: number;
  marketCap?: number;
  fiftyTwoWeekHigh?: number;
  fiftyTwoWeekLow?: number;
  shortName?: string;
  longName?: string;
}

export async function fetchQuote(yahooSymbol: string): Promise<YahooQuote | null> {
  try {
    const result = await yahooFinance.quote(yahooSymbol, {
      fields: [
        "regularMarketPrice", "regularMarketChange", "regularMarketChangePercent",
        "regularMarketVolume", "marketCap", "fiftyTwoWeekHigh", "fiftyTwoWeekLow",
        "shortName", "longName"
      ]
    });
    if (!result?.regularMarketPrice) return null;
    return {
      symbol: yahooSymbol,
      regularMarketPrice: result.regularMarketPrice ?? 0,
      regularMarketChange: result.regularMarketChange ?? 0,
      regularMarketChangePercent: result.regularMarketChangePercent ?? 0,
      regularMarketVolume: result.regularMarketVolume ?? 0,
      marketCap: result.marketCap ?? undefined,
      fiftyTwoWeekHigh: result.fiftyTwoWeekHigh ?? undefined,
      fiftyTwoWeekLow: result.fiftyTwoWeekLow ?? undefined,
      shortName: result.shortName ?? undefined,
      longName: result.longName ?? undefined,
    };
  } catch (err) {
    logger.warn({ yahooSymbol, err }, "Failed to fetch quote");
    return null;
  }
}

export async function fetchHistoricalBars(yahooSymbol: string, period: "1mo" | "3mo" | "6mo" | "1y" = "6mo"): Promise<OHLCVBar[]> {
  try {
    const periodMap: Record<string, string> = {
      "1mo": "1mo", "3mo": "3mo", "6mo": "6mo", "1y": "1y"
    };
    const result = await yahooFinance.historical(yahooSymbol, {
      period1: getPeriodStart(period),
      period2: new Date().toISOString().split("T")[0],
      interval: "1d",
    });
    if (!result || result.length === 0) return [];
    return result
      .filter(r => r.close && r.open && r.high && r.low)
      .map(r => ({
        date: r.date.toISOString().split("T")[0],
        open: parseFloat(r.open?.toFixed(2) ?? "0"),
        high: parseFloat(r.high?.toFixed(2) ?? "0"),
        low: parseFloat(r.low?.toFixed(2) ?? "0"),
        close: parseFloat(r.close?.toFixed(2) ?? "0"),
        volume: r.volume ?? 0,
      }));
  } catch (err) {
    logger.warn({ yahooSymbol, err }, "Failed to fetch historical bars");
    return [];
  }
}

function getPeriodStart(period: string): string {
  const now = new Date();
  switch (period) {
    case "1mo": now.setMonth(now.getMonth() - 1); break;
    case "3mo": now.setMonth(now.getMonth() - 3); break;
    case "6mo": now.setMonth(now.getMonth() - 6); break;
    case "1y": now.setFullYear(now.getFullYear() - 1); break;
    default: now.setMonth(now.getMonth() - 6);
  }
  return now.toISOString().split("T")[0];
}
