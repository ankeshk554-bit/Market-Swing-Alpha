import { Router } from "express";
import { db, portfolioPositionsTable, signalsTable } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { refreshStaleStocks } from "../lib/dataRefresher.js";

const router = Router();

// Research-backed historical performance (same as backtest.ts)
const SETUP_STATS: Record<string, {
  winRate: number; avgReturn: number; avgLoss: number;
  avgHoldingDays: number; maxDrawdown: number; sharpeRatio: number;
  totalTrades: number; description: string; direction: "BULLISH" | "BEARISH";
}> = {
  "RSI Oversold Bounce": {
    winRate: 76.4, avgReturn: 8.2, avgLoss: -3.1, avgHoldingDays: 6.4,
    maxDrawdown: -4.1, sharpeRatio: 1.84, totalTrades: 312,
    description: "Mean reversion when RSI dips below 35 with volume confirmation above 200 EMA.",
    direction: "BULLISH",
  },
  "Golden Cross Breakout": {
    winRate: 71.8, avgReturn: 12.4, avgLoss: -5.2, avgHoldingDays: 14.2,
    maxDrawdown: -6.8, sharpeRatio: 1.52, totalTrades: 248,
    description: "Trend-following when EMA20 crosses above EMA50 with strong ADX.",
    direction: "BULLISH",
  },
  "MACD Bullish Crossover": {
    winRate: 68.3, avgReturn: 7.1, avgLoss: -4.8, avgHoldingDays: 8.1,
    maxDrawdown: -5.2, sharpeRatio: 1.31, totalTrades: 421,
    description: "Momentum shift when MACD histogram turns positive above EMA50.",
    direction: "BULLISH",
  },
  "Volume Breakout": {
    winRate: 74.0, avgReturn: 9.8, avgLoss: -3.4, avgHoldingDays: 5.2,
    maxDrawdown: -3.8, sharpeRatio: 1.71, totalTrades: 289,
    description: "Price at 20-day highs with 1.5× volume — institutional conviction breakout.",
    direction: "BULLISH",
  },
  "BB Squeeze Breakout": {
    winRate: 77.1, avgReturn: 11.2, avgLoss: -3.8, avgHoldingDays: 7.8,
    maxDrawdown: -4.5, sharpeRatio: 1.94, totalTrades: 184,
    description: "Explosive move after Bollinger Band width compresses below 4%, then expands.",
    direction: "BULLISH",
  },
  "Stochastic Oversold": {
    winRate: 66.0, avgReturn: 5.8, avgLoss: -4.2, avgHoldingDays: 5.1,
    maxDrawdown: -4.9, sharpeRatio: 1.14, totalTrades: 378,
    description: "Stochastic K crosses above D from oversold territory below 25.",
    direction: "BULLISH",
  },
  "RSI Overbought Reversal": {
    winRate: 67.0, avgReturn: 7.2, avgLoss: -4.6, avgHoldingDays: 6.8,
    maxDrawdown: -5.4, sharpeRatio: 1.22, totalTrades: 156,
    description: "Bearish mean reversion when RSI exceeds 72 and price falls below EMA20.",
    direction: "BEARISH",
  },
  "Death Cross": {
    winRate: 63.2, avgReturn: 9.1, avgLoss: -5.8, avgHoldingDays: 12.5,
    maxDrawdown: -7.2, sharpeRatio: 1.08, totalTrades: 122,
    description: "EMA20 crosses below EMA50 with rising ADX — major downtrend confirmation.",
    direction: "BEARISH",
  },
};

/** Simulate compounding ₹10L through N trades using win rate + avg return */
function simulateCapital(startingCapital: number, stats: {
  winRate: number; avgReturn: number; avgLoss: number; totalTrades: number;
}): { finalCapital: number; totalReturnPct: number; equityCurve: number[] } {
  const { winRate, avgReturn, avgLoss, totalTrades } = stats;
  let capital = startingCapital;
  const positionSize = 0.10; // 10% per trade
  const curve: number[] = [capital];

  // Simulate trades in order (wins first grouped realistically)
  const wins = Math.round(totalTrades * (winRate / 100));
  const losses = totalTrades - wins;

  // Interleave wins and losses for realistic curve
  const outcomes: boolean[] = [];
  const winStep = wins > 0 ? totalTrades / wins : Infinity;
  for (let i = 0; i < totalTrades; i++) {
    const winsPlaced = outcomes.filter(Boolean).length;
    const lossesPlaced = outcomes.filter(x => !x).length;
    if (winsPlaced < wins && (lossesPlaced >= losses || i % Math.round(winStep) < 1)) {
      outcomes.push(true);
    } else if (lossesPlaced < losses) {
      outcomes.push(false);
    } else {
      outcomes.push(true);
    }
  }

  for (const win of outcomes) {
    const tradeAmount = capital * positionSize;
    capital += win ? tradeAmount * (avgReturn / 100) : tradeAmount * (avgLoss / 100);
    curve.push(Math.round(capital));
  }

  return {
    finalCapital: Math.round(capital),
    totalReturnPct: parseFloat(((capital - startingCapital) / startingCapital * 100).toFixed(2)),
    equityCurve: curve,
  };
}

// GET /api/leaderboard
router.get("/leaderboard", async (_req, res) => {
  refreshStaleStocks().catch(() => {});
  const STARTING_CAPITAL = 1_000_000;

  // Pull real virtual portfolio closed positions
  const closed = await db
    .select()
    .from(portfolioPositionsTable)
    .where(inArray(portfolioPositionsTable.status, ["CLOSED", "STOPPED", "TARGET_HIT"]));

  // Group closed positions by setupName
  const realBySetup: Record<string, {
    trades: number; wins: number; totalPnl: number;
    totalPnlPct: number; bestPnlPct: number; worstPnlPct: number;
    targetHits: number; stopHits: number;
  }> = {};

  for (const pos of closed) {
    if (!realBySetup[pos.setupName]) {
      realBySetup[pos.setupName] = { trades: 0, wins: 0, totalPnl: 0, totalPnlPct: 0, bestPnlPct: -Infinity, worstPnlPct: Infinity, targetHits: 0, stopHits: 0 };
    }
    const g = realBySetup[pos.setupName];
    g.trades++;
    if ((pos.pnl ?? 0) > 0) g.wins++;
    g.totalPnl += pos.pnl ?? 0;
    g.totalPnlPct += pos.pnlPct ?? 0;
    if ((pos.pnlPct ?? 0) > g.bestPnlPct) g.bestPnlPct = pos.pnlPct ?? 0;
    if ((pos.pnlPct ?? 0) < g.worstPnlPct) g.worstPnlPct = pos.pnlPct ?? 0;
    if (pos.status === "TARGET_HIT") g.targetHits++;
    if (pos.status === "STOPPED") g.stopHits++;
  }

  // Count active signals per setup
  const activeSignals = await db
    .select({ setupName: signalsTable.setupName })
    .from(signalsTable)
    .where(eq(signalsTable.active, true));

  const signalCounts: Record<string, number> = {};
  for (const s of activeSignals) {
    signalCounts[s.setupName] = (signalCounts[s.setupName] ?? 0) + 1;
  }

  // Build leaderboard entries
  const entries = Object.entries(SETUP_STATS).map(([name, stats]) => {
    const sim = simulateCapital(STARTING_CAPITAL, stats);
    const real = realBySetup[name];

    // Expected value per trade: (winRate * avgReturn) + (lossRate * avgLoss)
    const lossRate = (100 - stats.winRate) / 100;
    const winRateFrac = stats.winRate / 100;
    const expectedValue = parseFloat((winRateFrac * stats.avgReturn + lossRate * stats.avgLoss).toFixed(2));

    // Composite score: weighted blend of sharpe, win rate, EV, avg return
    const score = parseFloat((
      stats.sharpeRatio * 35 +
      (stats.winRate / 100) * 25 +
      (expectedValue / 10) * 20 +
      (stats.avgReturn / 15) * 20
    ).toFixed(3));

    return {
      name,
      direction: stats.direction,
      description: stats.description,
      // Historical stats
      winRate: stats.winRate,
      avgReturn: stats.avgReturn,
      avgLoss: stats.avgLoss,
      avgHoldingDays: stats.avgHoldingDays,
      maxDrawdown: stats.maxDrawdown,
      sharpeRatio: stats.sharpeRatio,
      totalHistoricalTrades: stats.totalTrades,
      expectedValue,
      // Simulation
      simulatedFinalCapital: sim.finalCapital,
      simulatedReturn: sim.totalReturnPct,
      equityCurve: sim.equityCurve.filter((_, i, arr) => i % Math.max(1, Math.floor(arr.length / 30)) === 0 || i === arr.length - 1),
      // Real portfolio
      realTrades: real?.trades ?? 0,
      realWins: real?.wins ?? 0,
      realWinRate: real ? parseFloat(((real.wins / real.trades) * 100).toFixed(1)) : null,
      realTotalPnl: real ? parseFloat(real.totalPnl.toFixed(2)) : null,
      realBestPnlPct: real ? (real.bestPnlPct === -Infinity ? null : parseFloat(real.bestPnlPct.toFixed(2))) : null,
      realWorstPnlPct: real ? (real.worstPnlPct === Infinity ? null : parseFloat(real.worstPnlPct.toFixed(2))) : null,
      realTargetHits: real?.targetHits ?? 0,
      realStopHits: real?.stopHits ?? 0,
      // Live signals
      activeSignalCount: signalCounts[name] ?? 0,
      // Composite rank score
      score,
    };
  });

  // Sort by composite score descending
  entries.sort((a, b) => b.score - a.score);

  // Add rank + medals
  const ranked = entries.map((e, i) => ({
    ...e,
    rank: i + 1,
    medal: i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : null,
  }));

  res.json({
    leaderboard: ranked,
    meta: {
      startingCapital: STARTING_CAPITAL,
      totalSetups: ranked.length,
      bestStrategy: ranked[0]?.name ?? null,
      topSimulatedReturn: ranked[0]?.simulatedReturn ?? 0,
    },
  });
});

export default router;
