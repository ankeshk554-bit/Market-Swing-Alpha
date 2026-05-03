import React, { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ComposedChart, BarChart, Bar, Line, Area, XAxis, YAxis,
  CartesianGrid, Tooltip as RechartsTooltip,
  ResponsiveContainer, Cell, ReferenceLine,
} from "recharts";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Link } from "wouter";
import {
  X, ExternalLink, ShoppingCart, TrendingUp, TrendingDown,
  WifiOff, Activity,
} from "lucide-react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

// ─── Indicator math ───────────────────────────────────────────────────────────

function computeEMA(data: number[], period: number): (number | null)[] {
  const k = 2 / (period + 1);
  const result: (number | null)[] = [];
  let ema: number | null = null;
  for (let i = 0; i < data.length; i++) {
    if (i < period - 1) {
      result.push(null);
    } else if (i === period - 1) {
      ema = data.slice(0, period).reduce((a, b) => a + b, 0) / period;
      result.push(ema);
    } else {
      ema = data[i] * k + ema! * (1 - k);
      result.push(ema);
    }
  }
  return result;
}

function computeRSI(closes: number[], period = 14): (number | null)[] {
  if (closes.length <= period) return closes.map(() => null);
  const result: (number | null)[] = Array(period).fill(null);
  let avgGain = 0, avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) avgGain += d; else avgLoss -= d;
  }
  avgGain /= period; avgLoss /= period;
  result.push(100 - 100 / (1 + avgGain / Math.max(avgLoss, 0.0001)));
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    const g = d > 0 ? d : 0, l = d < 0 ? -d : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    result.push(100 - 100 / (1 + avgGain / Math.max(avgLoss, 0.0001)));
  }
  return result;
}

function computeMACD(closes: number[]) {
  const ema12 = computeEMA(closes, 12);
  const ema26 = computeEMA(closes, 26);
  const macdLine = ema12.map((v, i) =>
    v != null && ema26[i] != null ? v - ema26[i]! : null
  );
  const validMacd = macdLine.filter((v): v is number => v != null);
  const sigRaw = computeEMA(validMacd, 9);
  const offset = macdLine.length - validMacd.length;
  const signal: (number | null)[] = [
    ...Array(offset).fill(null),
    ...sigRaw,
  ];
  const histogram = macdLine.map((v, i) =>
    v != null && signal[i] != null ? v - signal[i]! : null
  );
  return { macdLine, signal, histogram };
}

function fmtVol(v: number) {
  if (Math.abs(v) >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (Math.abs(v) >= 1e3) return `${(v / 1e3).toFixed(0)}K`;
  return `${v}`;
}

// ─── Weekly bar aggregation ───────────────────────────────────────────────────

function toWeeklyBars(bars: HistoryBar[]): HistoryBar[] {
  if (!bars.length) return bars;
  const result: HistoryBar[] = [];
  let wKey = "", wOpen = 0, wHigh = 0, wLow = Infinity, wClose = 0, wVol = 0, wDate = "";
  for (const bar of bars) {
    const d = new Date(bar.date);
    const day = d.getUTCDay();
    const monday = new Date(d);
    monday.setUTCDate(d.getUTCDate() - (day === 0 ? 6 : day - 1));
    monday.setUTCHours(0, 0, 0, 0);
    const key = monday.toISOString().split("T")[0];
    if (key !== wKey) {
      if (wKey) result.push({ date: wDate + "T00:00:00.000Z", open: wOpen, high: wHigh, low: wLow, close: wClose, volume: wVol });
      wKey = key; wDate = key; wOpen = bar.open; wHigh = bar.high; wLow = bar.low; wClose = bar.close; wVol = bar.volume;
    } else {
      wHigh = Math.max(wHigh, bar.high); wLow = Math.min(wLow, bar.low); wClose = bar.close; wVol += bar.volume;
    }
  }
  if (wKey) result.push({ date: wDate + "T00:00:00.000Z", open: wOpen, high: wHigh, low: wLow, close: wClose, volume: wVol });
  return result;
}

// ─── Types ────────────────────────────────────────────────────────────────────

interface HistoryBar {
  date: string; open: number; high: number; low: number; close: number; volume: number;
}
interface OFBar {
  date: string; vwap: number; avwapPeriodLow: number | null; avwapSwingHigh: number | null;
}
interface StockData {
  stock: { symbol: string; name: string; sector: string; currentPrice: number; change: number; changePct: number };
  history: HistoryBar[];
  indicators?: { rsi14?: number | null };
}
interface OrderFlowData { bars: OFBar[] }

interface Props {
  symbol: string;
  name?: string;
  onClose: () => void;
  onBuy?: () => void;
}

// ─── Tooltip ──────────────────────────────────────────────────────────────────

function ChartTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const d = payload[0]?.payload;
  return (
    <div className="bg-popover border border-border p-2 rounded shadow-xl text-[10px] font-mono space-y-0.5 min-w-[130px]">
      <p className="font-bold text-foreground border-b border-border pb-1 mb-1">{label}</p>
      <div className="grid grid-cols-2 gap-x-2">
        <span className="text-muted-foreground">O</span><span className={d?.close >= d?.open ? "text-emerald-400" : "text-rose-400"}>{d?.open?.toFixed(2)}</span>
        <span className="text-muted-foreground">H</span><span className="text-emerald-400">{d?.high?.toFixed(2)}</span>
        <span className="text-muted-foreground">L</span><span className="text-rose-400">{d?.low?.toFixed(2)}</span>
        <span className="text-muted-foreground">C</span><span className={d?.close >= d?.open ? "text-emerald-400" : "text-rose-400"}>{d?.close?.toFixed(2)}</span>
        {d?.vwap && <><span className="text-purple-400">VWAP</span><span className="text-purple-400">{d.vwap?.toFixed(2)}</span></>}
        {d?.ema20 && <><span className="text-sky-400">EMA20</span><span className="text-sky-400">{d.ema20?.toFixed(2)}</span></>}
        {d?.ema50 && <><span className="text-amber-400">EMA50</span><span className="text-amber-400">{d.ema50?.toFixed(2)}</span></>}
        {d?.ema200 && <><span className="text-rose-400">EMA200</span><span className="text-rose-400">{d.ema200?.toFixed(2)}</span></>}
      </div>
    </div>
  );
}

// ─── Main panel ───────────────────────────────────────────────────────────────

export function ScreenerChartPanel({ symbol, name, onClose, onBuy }: Props) {
  const [chartTf, setChartTf] = React.useState<"D" | "W">("D");
  const chartPeriod = chartTf === "W" ? "1y" : "3mo";

  // Stock + history
  const { data: stockData, isLoading: loadingStock } = useQuery<StockData>({
    queryKey: ["stock-detail", symbol, chartPeriod],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/stocks/${symbol}?period=${chartPeriod}`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    staleTime: 5 * 60_000,
  });

  // VWAP / orderflow (daily only)
  const { data: ofData } = useQuery<OrderFlowData>({
    queryKey: ["orderflow", symbol, chartPeriod],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/stocks/${symbol}/orderflow?period=${chartPeriod}`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    enabled: chartTf === "D",
    staleTime: 10 * 60_000,
  });

  // Live status + quote
  const { data: liveStatus } = useQuery<{ connected: boolean; wsReady: boolean }>({
    queryKey: ["live-status"],
    queryFn: async () => { const r = await fetch(`${BASE}/api/live/status`); return r.json(); },
    staleTime: 15_000,
  });
  const isLive = !!(liveStatus?.connected && liveStatus?.wsReady);

  const { data: liveQuote } = useQuery<{ lp: number; pc: number }>({
    queryKey: ["live-quote", symbol],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/live/quote/${symbol}`);
      if (!r.ok) throw new Error("no quote");
      return r.json();
    },
    enabled: isLive,
    refetchInterval: 5_000,
    staleTime: 4_000,
  });

  // Build chart data with indicators (daily or weekly)
  const chartData = useMemo(() => {
    if (!stockData?.history?.length) return [];
    const rawBars = chartTf === "W" ? toWeeklyBars(stockData.history) : stockData.history;
    const closes = rawBars.map(b => b.close);

    const ema20  = computeEMA(closes, 20);
    const ema50  = computeEMA(closes, 50);
    const ema200 = computeEMA(closes, 200);
    const rsi    = computeRSI(closes, 14);
    const { macdLine, signal, histogram } = computeMACD(closes);

    const ofByDate = new Map<string, OFBar>();
    if (chartTf === "D") (ofData?.bars ?? []).forEach(b => ofByDate.set(b.date, b));

    return rawBars.map((bar, i) => {
      const dateStr = bar.date.split("T")[0];
      const of = ofByDate.get(dateStr);
      return {
        ...bar, dateStr,
        bodyStart: Math.min(bar.open, bar.close),
        bodyEnd:   Math.max(bar.open, bar.close),
        isBullish: bar.close >= bar.open,
        ema20:  ema20[i],
        ema50:  ema50[i],
        ema200: ema200[i],
        rsi:    rsi[i],
        macd:   macdLine[i],
        signal: signal[i],
        hist:   histogram[i],
        vwap:   of?.vwap ?? null,
        avwap:  of?.avwapPeriodLow ?? null,
        avwapSwingHigh: of?.avwapSwingHigh ?? null,
      };
    });
  }, [stockData, ofData, chartTf]);

  const recentData = chartTf === "D" ? chartData.slice(-60) : chartData; // weekly: show all ~52 bars

  const prices = recentData.map(d => [d.high, d.low]).flat();
  const minP = Math.min(...prices) * 0.985;
  const maxP = Math.max(...prices) * 1.015;

  const ltp = liveQuote?.lp ?? stockData?.stock.currentPrice ?? 0;
  const pctChg = liveQuote?.pc ?? stockData?.stock.changePct ?? 0;
  const isUp = pctChg >= 0;

  // RSI range
  const rsiData = recentData.filter(d => d.rsi != null);
  const rsiMin = Math.max(0, Math.min(...rsiData.map(d => d.rsi!)) - 5);
  const rsiMax = Math.min(100, Math.max(...rsiData.map(d => d.rsi!)) + 5);

  return (
    <div className="fixed inset-y-0 right-0 z-40 w-[520px] bg-background border-l border-border shadow-2xl flex flex-col overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b bg-card shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold font-mono text-lg">{symbol}</span>
              {isLive ? (
                <span className="flex items-center gap-1 text-[9px] font-bold text-emerald-400 bg-emerald-950/50 border border-emerald-500/30 px-1.5 py-0.5 rounded-full">
                  <span className="animate-pulse h-1.5 w-1.5 bg-emerald-400 rounded-full inline-block" />
                  LIVE
                </span>
              ) : (
                <WifiOff className="h-3 w-3 text-muted-foreground/40" />
              )}
            </div>
            {name && <p className="text-[11px] text-muted-foreground truncate">{name}</p>}
          </div>
          <div className="text-right ml-2">
            <div className="font-bold font-mono text-lg">₹{ltp.toFixed(2)}</div>
            <div className={`text-xs font-mono font-semibold ${isUp ? "text-emerald-400" : "text-rose-400"}`}>
              {isUp ? "+" : ""}{pctChg.toFixed(2)}%
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 ml-2 shrink-0">
          <Button
            size="sm"
            className="h-7 px-2.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white gap-1"
            onClick={onBuy}
          >
            <ShoppingCart className="h-3 w-3" />
            Trade
          </Button>
          <Link href={`/stocks/${symbol}`}>
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs gap-1">
              <ExternalLink className="h-3 w-3" />
            </Button>
          </Link>
          <Button size="sm" variant="ghost" className="h-7 px-2" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Body — scrollable */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">

        {loadingStock ? (
          <div className="space-y-3 pt-4">
            <Skeleton className="h-[240px] w-full" />
            <Skeleton className="h-[80px] w-full" />
            <Skeleton className="h-[80px] w-full" />
          </div>
        ) : !recentData.length ? (
          <div className="flex items-center justify-center h-40 text-muted-foreground text-sm">
            No chart data available
          </div>
        ) : (
          <>
            {/* Indicator toggle legend + D/W timeframe toggle */}
            <div className="flex items-center justify-between px-1">
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px]">
                <span className="flex items-center gap-1"><span className="inline-block w-4 h-0.5 bg-sky-400" />EMA20</span>
                <span className="flex items-center gap-1"><span className="inline-block w-4 h-0.5 bg-amber-400" />EMA50</span>
                <span className="flex items-center gap-1"><span className="inline-block w-4 h-0.5 bg-rose-400" />EMA200</span>
                {chartTf === "D" && <span className="flex items-center gap-1"><span className="inline-block w-4 h-0.5 bg-purple-400" />VWAP</span>}
                {stockData?.indicators?.rsi14 != null && <span className="flex items-center gap-1"><span className="inline-block w-4 h-0.5 bg-indigo-400" />RSI {stockData.indicators.rsi14.toFixed(1)}</span>}
              </div>
              <div className="flex items-center gap-0.5">
                {(["D", "W"] as const).map(tf => (
                  <button
                    key={tf}
                    onClick={() => setChartTf(tf)}
                    className={`text-[10px] font-mono px-2 py-0.5 rounded border transition-all ${
                      chartTf === tf
                        ? "bg-sky-500/20 text-sky-300 border-sky-500/40"
                        : "text-muted-foreground border-border hover:text-foreground"
                    }`}
                  >{tf}</button>
                ))}
              </div>
            </div>

            {/* ── Price Chart ─────────────────────────────────────────── */}
            <div className="h-[240px]">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={recentData} margin={{ top: 4, right: 8, left: -10, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                  <XAxis dataKey="dateStr" tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 9 }}
                    tickLine={false} axisLine={false} minTickGap={35} />
                  <YAxis domain={[minP, maxP]}
                    tickFormatter={v => `₹${v.toFixed(0)}`}
                    tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 9 }}
                    tickLine={false} axisLine={false} orientation="right" width={52} />
                  <RechartsTooltip content={<ChartTooltip />} />

                  {/* Live LTP reference line */}
                  {ltp > 0 && (
                    <ReferenceLine y={ltp} stroke={isUp ? "rgba(52,211,153,0.5)" : "rgba(248,113,113,0.5)"}
                      strokeDasharray="4 4" strokeWidth={1} />
                  )}

                  {/* Candle bodies */}
                  <Bar dataKey="bodyEnd" barSize={4}>
                    {recentData.map((d, i) => (
                      <Cell key={i} fill={d.isBullish ? "rgb(52,211,153)" : "rgb(248,113,113)"} />
                    ))}
                  </Bar>

                  {/* EMA lines */}
                  <Line type="monotone" dataKey="ema20"  stroke="#38bdf8" dot={false} strokeWidth={1.5} activeDot={false} connectNulls />
                  <Line type="monotone" dataKey="ema50"  stroke="#fbbf24" dot={false} strokeWidth={1.5} activeDot={false} connectNulls />
                  <Line type="monotone" dataKey="ema200" stroke="#f87171" dot={false} strokeWidth={1.5} activeDot={false} connectNulls />

                  {/* VWAP */}
                  <Line type="monotone" dataKey="vwap"  stroke="#a78bfa" dot={false} strokeWidth={2} activeDot={false} connectNulls />
                  {chartTf === "D" && stockData?.indicators?.rsi14 != null && (
                    <Line type="monotone" dataKey="rsi" stroke="#6366f1" dot={false} strokeWidth={1.5} activeDot={false} connectNulls />
                  )}
                  {/* AVWAP period low */}
                  <Line type="monotone" dataKey="avwap" stroke="#fb923c" dot={false} strokeWidth={1.5} strokeDasharray="5 3" activeDot={false} connectNulls={false} />
                  <Line type="monotone" dataKey="avwapSwingHigh" stroke="#f43f5e" dot={false} strokeWidth={1.5} strokeDasharray="5 3" activeDot={false} connectNulls={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>

            {/* ── Volume ──────────────────────────────────────────────── */}
            <div className="h-[60px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={recentData} margin={{ top: 0, right: 8, left: -10, bottom: 0 }}>
                  <XAxis dataKey="dateStr" hide />
                  <YAxis tickFormatter={fmtVol} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 8 }}
                    tickLine={false} axisLine={false} orientation="right" width={38} />
                  <Bar dataKey="volume" barSize={3}>
                    {recentData.map((d, i) => (
                      <Cell key={i} fill={d.isBullish ? "rgba(52,211,153,0.5)" : "rgba(248,113,113,0.5)"} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* ── RSI ─────────────────────────────────────────────────── */}
            <div>
              <div className="flex items-center gap-2 text-[10px] text-muted-foreground px-1 mb-1">
                <Activity className="h-2.5 w-2.5" />
                <span>RSI (14)</span>
                {recentData.length > 0 && recentData[recentData.length - 1].rsi != null && (
                  <span className={`font-mono font-bold ${
                    recentData[recentData.length - 1].rsi! < 30 ? "text-emerald-400"
                    : recentData[recentData.length - 1].rsi! > 70 ? "text-rose-400"
                    : "text-foreground"
                  }`}>
                    {recentData[recentData.length - 1].rsi!.toFixed(1)}
                  </span>
                )}
              </div>
              <div className="h-[70px]">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={recentData} margin={{ top: 2, right: 8, left: -10, bottom: 0 }}>
                    <XAxis dataKey="dateStr" hide />
                    <YAxis domain={[rsiMin, rsiMax]} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 8 }}
                      tickLine={false} axisLine={false} orientation="right" width={28} tickCount={3} />
                    <ReferenceLine y={70} stroke="rgba(248,113,113,0.4)" strokeDasharray="3 3" strokeWidth={1} />
                    <ReferenceLine y={30} stroke="rgba(52,211,153,0.4)" strokeDasharray="3 3" strokeWidth={1} />
                    <defs>
                      <linearGradient id="rsiGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#6366f1" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#6366f1" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <Area type="monotone" dataKey="rsi" stroke="#6366f1" strokeWidth={1.5}
                      fill="url(#rsiGrad)" dot={false} connectNulls />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* ── MACD ────────────────────────────────────────────────── */}
            <div>
              <div className="flex items-center gap-2 text-[10px] text-muted-foreground px-1 mb-1">
                <Activity className="h-2.5 w-2.5" />
                <span>MACD (12/26/9)</span>
                {recentData.length > 0 && recentData[recentData.length - 1].hist != null && (
                  <span className={`font-mono font-bold ${
                    recentData[recentData.length - 1].hist! >= 0 ? "text-emerald-400" : "text-rose-400"
                  }`}>
                    {(recentData[recentData.length - 1].hist! >= 0 ? "+" : "")}
                    {recentData[recentData.length - 1].hist!.toFixed(2)}
                  </span>
                )}
              </div>
              <div className="h-[75px]">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={recentData} margin={{ top: 2, right: 8, left: -10, bottom: 0 }}>
                    <XAxis dataKey="dateStr" hide />
                    <YAxis tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 8 }}
                      tickLine={false} axisLine={false} orientation="right" width={38} tickCount={3}
                      tickFormatter={v => v.toFixed(1)} />
                    <ReferenceLine y={0} stroke="hsl(var(--border))" strokeWidth={1} />
                    {/* Histogram */}
                    <Bar dataKey="hist" barSize={3}>
                      {recentData.map((d, i) => (
                        <Cell key={i} fill={(d.hist ?? 0) >= 0 ? "rgba(52,211,153,0.7)" : "rgba(248,113,113,0.7)"} />
                      ))}
                    </Bar>
                    {/* MACD and signal lines */}
                    <Line type="monotone" dataKey="macd" stroke="#38bdf8" dot={false} strokeWidth={1.5} activeDot={false} connectNulls />
                    <Line type="monotone" dataKey="signal" stroke="#f97316" dot={false} strokeWidth={1.5} activeDot={false} connectNulls />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <div className="flex items-center gap-3 text-[9px] text-muted-foreground px-1 mt-1">
                <span className="flex items-center gap-1"><span className="inline-block w-3 h-0.5 bg-sky-400" />MACD</span>
                <span className="flex items-center gap-1"><span className="inline-block w-3 h-0.5 bg-orange-400" />Signal</span>
                <span className="flex items-center gap-1"><span className="inline-block w-3 h-1.5 bg-emerald-500/60 rounded-sm" />Histogram</span>
              </div>
            </div>

            {/* Footer CTA */}
            <div className="pt-2 pb-1">
              <Link href={`/stocks/${symbol}`}>
                <Button variant="outline" className="w-full h-8 text-xs gap-1.5">
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open Full Chart & Analysis
                </Button>
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
