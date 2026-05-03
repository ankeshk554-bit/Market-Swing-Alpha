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

export interface FundamentalsData {
  currentPrice: number;
  trailingEps:      number | null;
  forwardEps:       number | null;
  sharesOutstanding: number | null;
  freeCashflow:     number | null;
  trailingPE:       number | null;
  forwardPE:        number | null;
  pegRatio:         number | null;
  returnOnEquity:   number | null;
  debtToEquity:     number | null;
  revenueGrowth:    number | null;
  earningsGrowth:   number | null;
  targetMeanPrice:  number | null;
  bookValue:        number | null;
  priceToBook:      number | null;
}

export async function fetchFundamentals(yahooSymbol: string): Promise<FundamentalsData | null> {
  try {
    const result = await yahooFinance.quoteSummary(yahooSymbol, {
      modules: ["financialData", "defaultKeyStatistics"] as any,
    });
    const fd = (result as any).financialData;
    const ks = (result as any).defaultKeyStatistics;
    if (!fd && !ks) return null;
    const currentPrice: number = fd?.currentPrice ?? 0;
    if (!currentPrice) return null;
    return {
      currentPrice,
      trailingEps:      ks?.trailingEps      ?? null,
      forwardEps:       ks?.forwardEps       ?? null,
      sharesOutstanding: ks?.sharesOutstanding ?? null,
      freeCashflow:     fd?.freeCashflow     ?? null,
      trailingPE:       ks?.trailingPE       ?? null,
      forwardPE:        ks?.forwardPE        ?? null,
      pegRatio:         ks?.pegRatio         ?? null,
      returnOnEquity:   fd?.returnOnEquity   ?? null,
      debtToEquity:     fd?.debtToEquity     ?? null,
      revenueGrowth:    fd?.revenueGrowth    ?? null,
      earningsGrowth:   fd?.earningsGrowth   ?? null,
      targetMeanPrice:  fd?.targetMeanPrice  ?? null,
      bookValue:        ks?.bookValue        ?? null,
      priceToBook:      ks?.priceToBook      ?? null,
    };
  } catch (err) {
    logger.warn({ yahooSymbol, err }, "Failed to fetch fundamentals");
    return null;
  }
}

// ─── Options Chain ────────────────────────────────────────────────────────────

export interface OptionLeg {
  strike:            number;
  lastPrice:         number;
  bid:               number;
  ask:               number;
  volume:            number;
  openInterest:      number;
  impliedVolatility: number;
  inTheMoney:        boolean;
  change:            number;
  percentChange:     number;
}

export interface OptionsResult {
  spot:             number;
  expirationDates:  number[];   // unix timestamps
  calls:            OptionLeg[];
  puts:             OptionLeg[];
}

export async function fetchOptions(
  yahooSymbol: string,
  expiryDate?: Date,
): Promise<OptionsResult | null> {
  try {
    const opts: Record<string, unknown> = {};
    if (expiryDate) opts.date = expiryDate;
    const raw = await (yahooFinance as any).options(yahooSymbol, opts);

    const spot: number = raw.quote?.regularMarketPrice ?? 0;
    const expirationDates: number[] = (raw.expirationDates ?? []).map((d: unknown) =>
      typeof d === "number" ? d :
      d instanceof Date ? Math.floor(d.getTime() / 1000) : 0
    ).filter(Boolean);

    const chain = raw.options?.[0];
    if (!chain) return { spot, expirationDates, calls: [], puts: [] };

    const mapLeg = (c: any): OptionLeg => ({
      strike:            c.strike            ?? 0,
      lastPrice:         c.lastPrice         ?? 0,
      bid:               c.bid               ?? 0,
      ask:               c.ask               ?? 0,
      volume:            c.volume            ?? 0,
      openInterest:      c.openInterest      ?? 0,
      impliedVolatility: c.impliedVolatility ?? 0,
      inTheMoney:        c.inTheMoney        ?? false,
      change:            c.change            ?? 0,
      percentChange:     c.percentChange     ?? 0,
    });

    return {
      spot,
      expirationDates,
      calls: (chain.calls ?? []).map(mapLeg),
      puts:  (chain.puts  ?? []).map(mapLeg),
    };
  } catch (err) {
    logger.warn({ yahooSymbol, err }, "Failed to fetch options chain");
    return null;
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
