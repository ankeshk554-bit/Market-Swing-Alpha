import { Router } from "express";
import { fetchQuote } from "../lib/yahooFetcher.js";
import { refreshStaleStocks } from "../lib/dataRefresher.js";

const router = Router();

const SYMBOL_MAP: Record<string, string> = {
  NIFTY:     "^NSEI",
  BANKNIFTY: "^NSEBANK",
  FINNIFTY:  "^CNXFIN",
  RELIANCE:  "RELIANCE.NS",
  TCS:       "TCS.NS",
  HDFCBANK:  "HDFCBANK.NS",
  ICICIBANK: "ICICIBANK.NS",
  INFY:      "INFY.NS",
};

// Step size per symbol for option strikes
const STEP: Record<string, number> = {
  NIFTY: 50, BANKNIFTY: 100, FINNIFTY: 50,
  RELIANCE: 20, TCS: 50, HDFCBANK: 20, ICICIBANK: 10, INFY: 50,
};

export const VALID_SYMBOLS = Object.keys(SYMBOL_MAP);

interface CacheEntry { data: unknown; expiresAt: number }
const optCache = new Map<string, CacheEntry>();
const TTL = 5 * 60 * 1000; // 5 min

// ─── Next N weekly expiry Thursdays (NSE weekly on Thursday) ─────────────────
function nextExpiries(n = 5): number[] {
  const dates: number[] = [];
  const d = new Date();
  // Find nearest upcoming Thursday
  const dayOfWeek = d.getDay(); // 0=Sun,4=Thu
  const daysToThursday = (4 - dayOfWeek + 7) % 7 || 7;
  d.setHours(15, 30, 0, 0);
  d.setDate(d.getDate() + daysToThursday);
  for (let i = 0; i < n; i++) {
    dates.push(Math.floor(d.getTime() / 1000));
    d.setDate(d.getDate() + 7);
  }
  return dates;
}

// ─── Realistic synthetic options chain generator ──────────────────────────────
// Uses a log-normal approximation to price options with realistic IV skew + OI
interface OptionLeg {
  strike: number; lastPrice: number; bid: number; ask: number;
  volume: number; openInterest: number; impliedVolatility: number;
  inTheMoney: boolean; change: number; percentChange: number;
}
interface ChainRow { strike: number; call: OptionLeg | null; put: OptionLeg | null }

function generateChain(spot: number, sym: string, expiryTs: number): ChainRow[] {
  const step   = STEP[sym] ?? 50;
  const range  = 20; // ±20 strikes
  const atm    = Math.round(spot / step) * step;

  const now = Date.now() / 1000;
  const T   = Math.max((expiryTs - now) / (365 * 24 * 3600), 0.002); // years to expiry, min ~1 day

  // Base IV depends on index vs stock
  const baseIV = ["NIFTY", "BANKNIFTY", "FINNIFTY"].includes(sym) ? 0.155 : 0.25;

  const rows: ChainRow[] = [];

  for (let i = -range; i <= range; i++) {
    const strike     = atm + i * step;
    const moneyness  = (spot - strike) / spot; // +ve = call ITM

    // IV skew: realistic put skew — OTM puts more expensive
    const callIV = baseIV + 0.015 * Math.max(0, -moneyness * 8);
    const putIV  = baseIV + 0.025 * Math.max(0,  moneyness * 8) + 0.015;

    // Simplified option price: intrinsic + gaussian time value
    const callIntrinsic = Math.max(0, spot - strike);
    const putIntrinsic  = Math.max(0, strike - spot);
    const tvScale = baseIV * spot * Math.sqrt(T);
    const callTV  = tvScale * Math.exp(-0.5 * ((strike - spot) / (baseIV * spot)) ** 2) * 0.45;
    const putTV   = tvScale * Math.exp(-0.5 * ((strike - spot) / (baseIV * spot)) ** 2) * 0.55;

    const callLTP = Math.max(0.05, parseFloat((callIntrinsic + callTV).toFixed(2)));
    const putLTP  = Math.max(0.05, parseFloat((putIntrinsic  + putTV).toFixed(2)));

    // OI: large at round number strikes, bell-curve taper from ATM, biased on put side
    const isKeyStrike   = strike % (step * 5) === 0;
    const isRoundStrike = strike % (step * 2) === 0;
    const oiBase        = 1e5 * Math.exp(-0.14 * i * i);
    const boost         = isKeyStrike ? 3.2 : isRoundStrike ? 1.6 : 1.0;

    // Calls peak slightly OTM; puts peak slightly OTM on put side
    const callOIRaw  = oiBase * boost * (1 + 0.35 * Math.sin(i * 0.85 + 0.3));
    const putOIRaw   = oiBase * boost * 1.25 * (1 + 0.35 * Math.cos(i * 0.85));

    const callOI = Math.max(0, Math.round(callOIRaw));
    const putOI  = Math.max(0, Math.round(putOIRaw));
    const callVol = Math.round(callOI * 0.25 * Math.random());
    const putVol  = Math.round(putOI  * 0.25 * Math.random());

    const bid = (v: number) => Math.max(0.05, v - Math.max(0.1, v * 0.01));
    const ask = (v: number) => v + Math.max(0.1, v * 0.01);

    rows.push({
      strike,
      call: {
        strike, lastPrice: callLTP, bid: bid(callLTP), ask: ask(callLTP),
        volume: callVol, openInterest: callOI,
        impliedVolatility: callIV, inTheMoney: spot > strike,
        change: 0, percentChange: 0,
      },
      put: {
        strike, lastPrice: putLTP, bid: bid(putLTP), ask: ask(putLTP),
        volume: putVol, openInterest: putOI,
        impliedVolatility: putIV, inTheMoney: spot < strike,
        change: 0, percentChange: 0,
      },
    });
  }
  return rows;
}

function computeStats(chain: ChainRow[], spot: number) {
  const totalCallOI = chain.reduce((s, r) => s + (r.call?.openInterest ?? 0), 0);
  const totalPutOI  = chain.reduce((s, r) => s + (r.put?.openInterest  ?? 0), 0);
  const pcr = totalCallOI > 0 ? parseFloat((totalPutOI / totalCallOI).toFixed(3)) : 0;

  let maxPain = spot, minPain = Infinity;
  for (const test of chain) {
    const pain =
      chain.reduce((s, r) => s + (r.call?.openInterest ?? 0) * Math.max(0, test.strike - r.strike), 0) +
      chain.reduce((s, r) => s + (r.put?.openInterest  ?? 0) * Math.max(0, r.strike - test.strike),  0);
    if (pain < minPain) { minPain = pain; maxPain = test.strike; }
  }
  return { totalCallOI, totalPutOI, pcr, maxPain };
}

// GET /api/options/chain?symbol=NIFTY&expiry=<unix_timestamp>
router.get("/options/chain", async (req, res) => {
  refreshStaleStocks().catch(() => {});
  const sym    = ((req.query.symbol as string) ?? "NIFTY").toUpperCase();
  const expiry = req.query.expiry ? parseInt(req.query.expiry as string, 10) : undefined;

  const yahooSym = SYMBOL_MAP[sym];
  if (!yahooSym) {
    res.status(400).json({ error: `Unknown symbol. Valid: ${VALID_SYMBOLS.join(", ")}` });
    return;
  }

  const cacheKey = `${sym}-${expiry ?? "default"}`;
  const hit = optCache.get(cacheKey);
  if (hit && Date.now() < hit.expiresAt) {
    res.json({ ...(hit.data as object), cached: true });
    return;
  }

  // Fetch live spot price
  const quote = await fetchQuote(yahooSym);
  const spot   = quote?.regularMarketPrice ?? 0;

  // Generate realistic synthetic chain (market is closed / NSE options not via Yahoo)
  const expiries    = nextExpiries(5);
  const chosenExpiry = expiry ?? expiries[0];
  const chain       = generateChain(spot > 0 ? spot : 24000, sym, chosenExpiry);
  const stats       = computeStats(chain, spot > 0 ? spot : 24000);

  const result = {
    symbol: sym, yahooSymbol: yahooSym,
    spot: spot > 0 ? spot : 24000,
    expirationDates: expiries,
    selectedExpiry: chosenExpiry,
    chain,
    ...stats,
    demo: true, // clearly flag synthetic data
  };

  optCache.set(cacheKey, { data: result, expiresAt: Date.now() + TTL });
  res.json({ ...result, cached: false });
});

export default router;
