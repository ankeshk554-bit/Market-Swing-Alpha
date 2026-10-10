import React, { useState, useMemo } from "react";
import { useGetStock, useAddToWatchlist } from "@workspace/api-client-react";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "wouter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { PriceChange } from "@/components/price-change";
import { RsiBadge } from "@/components/rsi-badge";
import { OrderDialog } from "@/components/order-dialog";
import { RiskOverlay } from "@/components/risk-overlay";
import {
  BookmarkPlus, Loader2, ArrowLeft, ExternalLink,
  Newspaper, Clock, Activity, BarChart3, TrendingUp, TrendingDown, Minus,
  Wifi, WifiOff, Radio, ShoppingCart, Calculator, RefreshCw, Bell,
} from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Link } from "wouter";
import {
  ComposedChart, BarChart,
  Line, Bar, Area,
  XAxis, YAxis, CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer, Cell, ReferenceLine, Customized,
} from "recharts";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

// ─── Types ────────────────────────────────────────────────────────────────────

interface NewsArticle {
  uuid: string; title: string; publisher: string; link: string;
  publishedAt: string; relatedTickers: string[];
  sentiment: { score: number; label: "BULLISH" | "BEARISH" | "NEUTRAL"; strength: string; matchedBullish: string[]; matchedBearish: string[] };
}
interface NewsData {
  articles: NewsArticle[];
  aggregate: { overall: number; label: "BULLISH" | "BEARISH" | "NEUTRAL"; bullishCount: number; bearishCount: number; neutralCount: number };
  fetchedAt: string;
}

interface OFBar {
  date: string; close: number;
  vwap: number; vwapUpper1: number; vwapLower1: number; vwapUpper2: number; vwapLower2: number;
  avwapPeriodLow: number | null; avwapSwingLow: number | null; avwapSwingHigh: number | null;
  buyVolume: number; sellVolume: number; delta: number; cumulativeDelta: number;
}
interface VolumeBucket { priceLow: number; priceHigh: number; priceMid: number; volume: number; isPoc: boolean; isValueArea: boolean; }
interface OrderFlowData {
  vwap: { current: number; upper1: number; lower1: number; upper2: number; lower2: number; distancePct: number; aboveVwap: boolean; slope: string };
  avwapPeriodLow: { anchorDate: string; current: number | null; distancePct: number | null; aboveAvwap: boolean | null };
  avwapSwingLow: { anchorDate: string; current: number | null; distancePct: number | null; aboveAvwap: boolean | null };
  avwapSwingHigh: { anchorDate: string; current: number | null; distancePct: number | null; aboveAvwap: boolean | null };
  bars: OFBar[];
  volumeProfile: VolumeBucket[];
  metrics: { totalBuyVolume: number; totalSellVolume: number; totalDelta: number; buyPressurePct: number; vwapSignal: string; orderFlowBias: string };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function timeAgo(iso: string): string {
  const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}
function sentimentColor(label: string) {
  return label === "BULLISH" ? "text-emerald-400" : label === "BEARISH" ? "text-rose-400" : "text-slate-400";
}
function sentimentBorderColor(label: string) {
  return label === "BULLISH" ? "border-l-emerald-500" : label === "BEARISH" ? "border-l-rose-500" : "border-l-slate-600";
}
function fmtVol(v: number) {
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (Math.abs(v) >= 1_000) return `${(v / 1_000).toFixed(0)}K`;
  return `${v}`;
}
function biasColor(bias: string) {
  return bias === "BUYING" ? "text-emerald-400" : bias === "SELLING" ? "text-rose-400" : "text-slate-400";
}

// ─── EMA computation ──────────────────────────────────────────────────────────
function computeEMA(prices: number[], period: number): (number | null)[] {
  const result: (number | null)[] = [];
  if (prices.length === 0) return result;
  const k = 2 / (period + 1);
  let ema = 0; let ready = false; let sum = 0; let count = 0;
  for (let i = 0; i < prices.length; i++) {
    if (!ready) {
      sum += prices[i]; count++;
      if (count >= period) { ema = sum / period; ready = true; result.push(parseFloat(ema.toFixed(2))); }
      else result.push(null);
    } else {
      ema = prices[i] * k + ema * (1 - k);
      result.push(parseFloat(ema.toFixed(2)));
    }
  }
  return result;
}

// ─── Support & Resistance pivot detection ─────────────────────────────────────
interface SRLevel { price: number; type: "support" | "resistance"; strength: number }

function detectSRLevels(
  bars: Array<{ high: number; low: number; close: number }>,
  lookback = 3,
  clusterPct = 0.008,
  maxLevels = 6,
): SRLevel[] {
  const pivotHighs: number[] = [];
  const pivotLows:  number[] = [];

  for (let i = lookback; i < bars.length - lookback; i++) {
    const hi = bars[i].high; const lo = bars[i].low;
    let isHigh = true, isLow = true;
    for (let j = 1; j <= lookback; j++) {
      if (bars[i - j].high >= hi || bars[i + j].high >= hi) isHigh = false;
      if (bars[i - j].low  <= lo || bars[i + j].low  <= lo) isLow  = false;
    }
    if (isHigh) pivotHighs.push(hi);
    if (isLow)  pivotLows.push(lo);
  }

  function cluster(prices: number[]): Array<{ price: number; count: number }> {
    const sorted = [...prices].sort((a, b) => a - b);
    const groups: Array<{ sum: number; count: number }> = [];
    for (const p of sorted) {
      const g = groups.find(g => Math.abs(g.sum / g.count - p) / p < clusterPct);
      if (g) { g.sum += p; g.count++; }
      else    groups.push({ sum: p, count: 1 });
    }
    return groups.map(g => ({ price: parseFloat((g.sum / g.count).toFixed(2)), count: g.count }));
  }

  const resistances = cluster(pivotHighs).map(c => ({ price: c.price, type: "resistance" as const, strength: c.count }));
  const supports    = cluster(pivotLows).map(c  => ({ price: c.price, type: "support"    as const, strength: c.count }));

  return [...resistances, ...supports]
    .sort((a, b) => b.strength - a.strength)
    .slice(0, maxLevels);
}

// ─── Custom candlestick SVG renderer (recharts <Customized>) ──────────────────
function CandlestickLayer(props: any) {
  const { xAxisMap, yAxisMap, data } = props;
  const xAxis = xAxisMap && (xAxisMap[0] ?? Object.values(xAxisMap)[0]) as any;
  const yAxis = yAxisMap && (yAxisMap[0] ?? Object.values(yAxisMap)[0]) as any;
  if (!xAxis?.scale || !yAxis?.scale || !data?.length) return null;
  const xScale = xAxis.scale;
  const yScale = yAxis.scale;
  const bw: number = typeof xScale.bandwidth === "function" ? xScale.bandwidth() : 8;
  const candleW = Math.max(2, Math.min(12, bw * 0.72));

  return (
    <g>
      {(data as any[]).map((d, i) => {
        const xLeft = xScale(d.dateStr ?? d.date ?? i);
        if (xLeft == null) return null;
        const cx = xLeft + bw / 2;
        const openY  = yScale(d.open);
        const closeY = yScale(d.close);
        const highY  = yScale(d.high);
        const lowY   = yScale(d.low);
        const bodyTop = Math.min(openY, closeY);
        const bodyH   = Math.max(1, Math.abs(closeY - openY));
        const bull = d.close >= d.open;
        const bodyFill = bull ? "#22c55e" : "#ef4444";
        const wickStroke = bull ? "#16a34a" : "#dc2626";
        return (
          <g key={i}>
            <line x1={cx} y1={highY} x2={cx} y2={lowY} stroke={wickStroke} strokeWidth={1} />
            <rect x={cx - candleW / 2} y={bodyTop} width={candleW} height={bodyH} fill={bodyFill} />
          </g>
        );
      })}
    </g>
  );
}

function slopeIcon(slope: string) {
  return slope === "rising" ? <TrendingUp className="h-3 w-3 text-emerald-400 inline ml-1" />
    : slope === "falling" ? <TrendingDown className="h-3 w-3 text-rose-400 inline ml-1" />
    : <Minus className="h-3 w-3 text-slate-400 inline ml-1" />;
}

// ─── Custom chart tooltip ─────────────────────────────────────────────────────

function PriceTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="bg-popover border border-border p-3 rounded-md shadow-lg text-xs font-mono space-y-1">
      <p className="font-bold text-foreground mb-1">{label}</p>
      <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
        <span className="text-muted-foreground">O:</span><span className={d.close >= d.open ? "text-green-400" : "text-red-400"}>{d.open?.toFixed(2)}</span>
        <span className="text-muted-foreground">H:</span><span className="text-foreground">{d.high?.toFixed(2)}</span>
        <span className="text-muted-foreground">L:</span><span className="text-foreground">{d.low?.toFixed(2)}</span>
        <span className="text-muted-foreground">C:</span><span className={d.close >= d.open ? "text-green-400" : "text-red-400"}>{d.close?.toFixed(2)}</span>
        <span className="text-muted-foreground">V:</span><span className="text-foreground">{fmtVol(d.volume ?? 0)}</span>
        {d.vwap != null && <><span className="text-purple-400">VWAP:</span><span className="text-purple-400">₹{d.vwap?.toFixed(2)}</span></>}
        {d.avwapPeriodLow != null && <><span className="text-orange-400">AVWAP-L:</span><span className="text-orange-400">₹{d.avwapPeriodLow?.toFixed(2)}</span></>}
        {d.avwapSwingLow != null && <><span className="text-cyan-400">AVWAP-S:</span><span className="text-cyan-400">₹{d.avwapSwingLow?.toFixed(2)}</span></>}
        {d.avwapSwingHigh != null && <><span className="text-rose-400">AVWAP-T:</span><span className="text-rose-400">₹{d.avwapSwingHigh?.toFixed(2)}</span></>}
      </div>
    </div>
  );
}

function DeltaTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="bg-popover border border-border p-2 rounded-md shadow-lg text-xs font-mono space-y-0.5">
      <p className="font-bold text-foreground">{label}</p>
      <p><span className="text-emerald-400">Buy: </span>{fmtVol(d.buyVolume)}</p>
      <p><span className="text-rose-400">Sell: </span>{fmtVol(d.sellVolume)}</p>
      <p><span className={d.delta >= 0 ? "text-emerald-400" : "text-rose-400"}>Delta: </span>{d.delta >= 0 ? "+" : ""}{fmtVol(d.delta)}</p>
    </div>
  );
}

// ─── Weekly bar aggregation ───────────────────────────────────────────────────

function toWeeklyBars(bars: Array<{ date: string; open: number; high: number; low: number; close: number; volume: number }>) {
  if (!bars.length) return bars;
  const result: typeof bars = [];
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

// ─── Quick Stock View (for non-universe stocks) ───────────────────────────────

function QuickStockView({ symbol, quick }: {
  symbol: string;
  quick: {
    symbol: string; name: string; exchange: string; sector: string | null; inUniverse: boolean;
    currentPrice: number; change: number; changePct: number; volume: number;
    marketCap: number | null; high52w: number | null; low52w: number | null;
    history: Array<{ date: string; open: number; high: number; low: number; close: number; volume: number }>;
    indicators: Record<string, number | null> | null;
  };
}) {
  const [orderOpen, setOrderOpen] = useState(false);
  const [orderSide, setOrderSide] = useState<"BUY" | "SELL">("BUY");
  const [showQEma20, setShowQEma20] = useState(true);
  const [showQEma50, setShowQEma50] = useState(true);
  const [showQEma200, setShowQEma200] = useState(false);
  const [showQSR, setShowQSR] = useState(true);
  const [chartTf, setChartTf] = useState<"D" | "W">("D");

  const dailyChartData = useMemo(() => {
    const closes = quick.history.map(d => d.close);
    const ema20vals  = computeEMA(closes, 20);
    const ema50vals  = computeEMA(closes, 50);
    const ema200vals = computeEMA(closes, 200);
    return quick.history.map((d, i) => ({
      ...d, dateStr: d.date.split("T")[0], isBullish: d.close >= d.open,
      ema20: ema20vals[i], ema50: ema50vals[i], ema200: ema200vals[i],
    }));
  }, [quick.history]);

  const weeklyChartData = useMemo(() => {
    const wb = toWeeklyBars(quick.history);
    const closes = wb.map(d => d.close);
    const ema20vals  = computeEMA(closes, 20);
    const ema50vals  = computeEMA(closes, 50);
    const ema200vals = computeEMA(closes, 200);
    return wb.map((d, i) => ({
      ...d, dateStr: d.date.split("T")[0], isBullish: d.close >= d.open,
      ema20: ema20vals[i], ema50: ema50vals[i], ema200: ema200vals[i],
    }));
  }, [quick.history]);

  const chartData = chartTf === "W" ? weeklyChartData : dailyChartData;
  const minLow = chartData.length ? Math.min(...chartData.map(d => d.low)) * 0.98 : 0;
  const maxHigh = chartData.length ? Math.max(...chartData.map(d => d.high)) * 1.02 : 0;
  const qSrLevels = useMemo(() => detectSRLevels(chartData), [chartData]);

  const ind = quick.indicators;

  return (
    <div className="space-y-6 pb-20">
      <div className="flex items-center text-sm text-muted-foreground mb-4">
        <Link href="/stocks" className="hover:text-primary flex items-center">
          <ArrowLeft className="h-4 w-4 mr-1" /> Back to list
        </Link>
      </div>

      {/* Not in universe notice */}
      <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-950/10 px-4 py-2.5 text-sm text-amber-300">
        <Activity className="h-4 w-4 shrink-0" />
        <span><strong>{symbol}</strong> is not in the screener universe — showing live data from Yahoo Finance. Order flow, VWAP analysis and signals are not available.</span>
      </div>

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-3xl font-bold tracking-tight">{quick.symbol}</h1>
            <Badge variant="outline">{quick.exchange}</Badge>
            {quick.sector && <Badge variant="secondary">{quick.sector}</Badge>}
          </div>
          <p className="text-muted-foreground mt-1">{quick.name}</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right">
            <div className="text-3xl font-bold font-mono">
              ₹{quick.currentPrice.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
            <div className={`font-mono text-sm ${quick.changePct >= 0 ? "text-green-500" : "text-red-500"}`}>
              {quick.changePct >= 0 ? "+" : ""}{quick.change.toFixed(2)} ({quick.changePct >= 0 ? "+" : ""}{quick.changePct.toFixed(2)}%)
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              variant="default"
              size="sm"
              className="bg-green-600 hover:bg-green-500"
              onClick={() => { setOrderSide("BUY"); setOrderOpen(true); }}
            >
              <ShoppingCart className="h-4 w-4 mr-1" /> Buy
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => { setOrderSide("SELL"); setOrderOpen(true); }}
            >
              Sell
            </Button>
          </div>
        </div>
      </div>

      {/* Key stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: "52W High", value: quick.high52w ? `₹${quick.high52w.toLocaleString("en-IN")}` : "—" },
          { label: "52W Low", value: quick.low52w ? `₹${quick.low52w.toLocaleString("en-IN")}` : "—" },
          { label: "Volume", value: fmtVol(quick.volume) },
          { label: "Market Cap", value: quick.marketCap ? `₹${(quick.marketCap / 1e9).toFixed(1)}B` : "—" },
        ].map(stat => (
          <Card key={stat.label}>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">{stat.label}</p>
              <p className="text-lg font-bold font-mono mt-1">{stat.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {quick.sector && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Similar Stocks</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {["HCLTECH", "TCS", "INFY", "TECHM"].filter(s => s !== quick.symbol).map(sym => (
                <Link key={sym} href={`/stocks/${sym}`}>
                  <div className="rounded-lg border border-border/70 bg-background/50 px-3 py-2 hover:bg-muted/40 transition-colors">
                    <div className="font-mono font-semibold text-sm">{sym}</div>
                    <div className="text-[10px] text-muted-foreground truncate">{quick.sector}</div>
                  </div>
                </Link>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Indicators row */}
      {ind && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Technical Indicators</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-3 md:grid-cols-6 gap-4">
              {[
                { label: "RSI 14", value: ind.rsi14?.toFixed(1) ?? "—", color: ind.rsi14 != null ? (ind.rsi14 < 35 ? "text-emerald-400" : ind.rsi14 > 65 ? "text-rose-400" : "text-foreground") : "" },
                { label: "EMA 20", value: ind.ema20?.toFixed(2) ?? "—", color: ind.ema20 != null && ind.ema20 < quick.currentPrice ? "text-emerald-400" : "text-rose-400" },
                { label: "EMA 50", value: ind.ema50?.toFixed(2) ?? "—", color: ind.ema50 != null && ind.ema50 < quick.currentPrice ? "text-emerald-400" : "text-rose-400" },
                { label: "MACD", value: ind.macdLine?.toFixed(2) ?? "—", color: ind.macdLine != null ? (ind.macdLine > 0 ? "text-emerald-400" : "text-rose-400") : "" },
                { label: "ATR 14", value: ind.atr14?.toFixed(2) ?? "—", color: "text-foreground" },
                { label: "ADX 14", value: ind.adx14?.toFixed(1) ?? "—", color: ind.adx14 != null ? (ind.adx14 > 25 ? "text-amber-400" : "text-muted-foreground") : "" },
              ].map(i => (
                <div key={i.label} className="text-center">
                  <p className="text-[10px] text-muted-foreground uppercase tracking-wide">{i.label}</p>
                  <p className={`text-sm font-bold font-mono mt-1 ${i.color}`}>{i.value}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Price chart */}
      {(dailyChartData.length > 0 || weeklyChartData.length > 0) && (
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <CardTitle className="text-sm">Price History</CardTitle>
              <div className="flex items-center gap-1">
                {/* D/W toggle */}
                {(["D", "W"] as const).map(tf => (
                  <button key={tf} onClick={() => setChartTf(tf)}
                    className={`text-[10px] px-2 py-0.5 rounded border font-mono transition-all ${chartTf === tf ? "bg-sky-500/20 text-sky-300 border-sky-500/40" : "text-muted-foreground border-border"}`}>{tf}</button>
                ))}
                <span className="text-muted-foreground/30 mx-0.5">|</span>
                <button onClick={() => setShowQEma20(v => !v)}
                  className={`text-[10px] px-2 py-0.5 rounded border font-mono transition-all ${showQEma20 ? "bg-yellow-500/20 text-yellow-400 border-yellow-500/40" : "text-muted-foreground border-border"}`}>EMA20</button>
                <button onClick={() => setShowQEma50(v => !v)}
                  className={`text-[10px] px-2 py-0.5 rounded border font-mono transition-all ${showQEma50 ? "bg-blue-500/20 text-blue-400 border-blue-500/40" : "text-muted-foreground border-border"}`}>EMA50</button>
                <button onClick={() => setShowQEma200(v => !v)}
                  className={`text-[10px] px-2 py-0.5 rounded border font-mono transition-all ${showQEma200 ? "bg-rose-500/20 text-rose-400 border-rose-500/40" : "text-muted-foreground border-border"}`}>EMA200</button>
                <span className="text-muted-foreground/30 mx-0.5">|</span>
                <button onClick={() => setShowQSR(v => !v)}
                  className={`text-[10px] px-2 py-0.5 rounded border font-mono transition-all ${showQSR ? "bg-slate-500/20 text-slate-300 border-slate-500/40" : "text-muted-foreground border-border"}`}>S/R</button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="px-2 pb-2">
            <ResponsiveContainer width="100%" height={280}>
              <ComposedChart data={chartData} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(255,255,255,0.05)" />
                <XAxis dataKey="dateStr" tick={{ fontSize: 9, fill: "#94a3b8" }}
                  tickFormatter={v => { const d = new Date(v); return `${d.getDate()}/${d.getMonth() + 1}`; }}
                  interval={Math.floor(chartData.length / 7)} tickLine={false} axisLine={false}
                />
                <YAxis domain={[minLow, maxHigh]} tick={{ fontSize: 9, fill: "#94a3b8" }}
                  tickFormatter={v => `₹${v.toFixed(0)}`} width={58} orientation="right" tickLine={false} axisLine={false}
                />
                <RechartsTooltip content={<PriceTooltip />} />
                {/* Proper OHLC candlesticks with wicks */}
                <Customized component={CandlestickLayer} />
                {/* EMA overlays */}
                {showQEma20  && <Line type="monotone" dataKey="ema20"  stroke="#eab308" dot={false} strokeWidth={1.5} activeDot={false} connectNulls />}
                {showQEma50  && <Line type="monotone" dataKey="ema50"  stroke="#3b82f6" dot={false} strokeWidth={1.5} activeDot={false} connectNulls />}
                {showQEma200 && <Line type="monotone" dataKey="ema200" stroke="#f43f5e" dot={false} strokeWidth={1.5} activeDot={false} connectNulls />}
                {/* S/R levels */}
                {showQSR && qSrLevels.map((lvl, i) => (
                  <ReferenceLine key={i} y={lvl.price}
                    stroke={lvl.type === "resistance" ? "rgba(248,113,113,0.65)" : "rgba(74,222,128,0.65)"}
                    strokeWidth={lvl.strength > 1 ? 1.5 : 1}
                    strokeDasharray={lvl.strength > 1 ? "none" : "4 3"}
                    label={{ value: `${lvl.type === "resistance" ? "R" : "S"} ₹${lvl.price.toFixed(0)}`, position: "insideTopRight", fill: lvl.type === "resistance" ? "#f87171" : "#4ade80", fontSize: 9 }}
                  />
                ))}
              </ComposedChart>
            </ResponsiveContainer>
            {/* Volume sub-chart */}
            <ResponsiveContainer width="100%" height={60}>
              <BarChart data={chartData} margin={{ top: 0, right: 8, left: 0, bottom: 0 }}>
                <XAxis dataKey="dateStr" hide />
                <YAxis hide />
                <Bar dataKey="volume" maxBarSize={8}>
                  {chartData.map((d, i) => (
                    <Cell key={i} fill={d.isBullish ? "rgba(34,197,94,0.5)" : "rgba(239,68,68,0.5)"} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}

      <OrderDialog
        open={orderOpen}
        onClose={() => setOrderOpen(false)}
        symbol={quick.symbol}
        currentPrice={quick.currentPrice}
        defaultSide={orderSide}
      />
    </div>
  );
}

// ─── Reverse DCF Types ────────────────────────────────────────────────────────

interface DcfScenario {
  label: string; color: string; growthPct: number; fairValue: number; upsidePct: number;
}
interface DcfResult {
  symbol: string; currentPrice: number; baseEarnings: number; earningsType: string;
  impliedGrowthPct: number | null;
  discountRatePct: number; terminalGrowthPct: number; years: number;
  scenarios: DcfScenario[];
  fundamentals: {
    trailingEps: number | null; forwardEps: number | null;
    trailingPE: number | null; forwardPE: number | null;
    pegRatio: number | null; returnOnEquity: number | null;
    debtToEquity: number | null; revenueGrowth: number | null;
    earningsGrowth: number | null; targetMeanPrice: number | null;
    bookValue: number | null; priceToBook: number | null;
  };
}

// ─── Reverse DCF Card ─────────────────────────────────────────────────────────

function ReverseDcfCard({ symbol }: { symbol: string }) {
  const [discountRate,   setDiscountRate  ] = useState("0.12");
  const [terminalGrowth, setTerminalGrowth] = useState("0.04");
  const [years,          setYears         ] = useState("10");

  const { data, isLoading, isError, refetch, isFetching } = useQuery<DcfResult>({
    queryKey: ["reverse-dcf", symbol, discountRate, terminalGrowth, years],
    queryFn: async () => {
      const r = await fetch(
        `${BASE}/api/stocks/${symbol}/reverse-dcf?discountRate=${discountRate}&terminalGrowth=${terminalGrowth}&years=${years}`
      );
      if (!r.ok) {
        const e = await r.json().catch(() => ({}));
        throw new Error(e.error ?? "Failed to fetch DCF data");
      }
      return r.json();
    },
    enabled: !!symbol,
    staleTime: 20 * 60 * 1000,
    retry: false,
  });

  const g = data?.impliedGrowthPct ?? null;
  const gColor = g == null        ? "text-muted-foreground"
               : g >= 25         ? "text-rose-400"
               : g >= 15         ? "text-amber-400"
               : g >= 8          ? "text-emerald-400"
               : g >= 0          ? "text-cyan-400"
               :                   "text-violet-400";
  const gLabel = g == null        ? "Not determinable"
               : g >= 25         ? "Very high expectations — high risk"
               : g >= 15         ? "Elevated growth priced in"
               : g >= 8          ? "Reasonable growth priced in"
               : g >= 0          ? "Low growth priced in — potential value"
               :                   "Shrinkage priced in — deeply cheap or value trap";

  const fmtRoe = (v: number | null) => v != null ? `${(v * 100).toFixed(1)}%` : "—";
  const fmtPct = (v: number | null) => v != null ? `${(v * 100).toFixed(1)}%` : "—";

  const scenarioColorMap: Record<string, string> = {
    rose:    "text-rose-400",
    amber:   "text-amber-400",
    emerald: "text-emerald-400",
    violet:  "text-violet-400",
    cyan:    "text-cyan-400",
  };

  return (
    <Card>
      <CardHeader className="pb-2 border-b">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Calculator className="h-4 w-4 text-violet-400" />
            <span className="font-semibold text-base">Reverse DCF</span>
            <span className="text-[10px] text-muted-foreground/60 font-normal">What growth is the market pricing in?</span>
          </div>
          <button onClick={() => refetch()} disabled={isFetching} className="text-muted-foreground hover:text-foreground transition-colors">
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
          </button>
        </div>
      </CardHeader>

      <CardContent className="pt-4 space-y-4">
        {/* Param controls */}
        <div className="flex gap-2 flex-wrap">
          {[
            { label: "Discount",  val: discountRate,   set: setDiscountRate,   opts: [["10%","0.10"],["12%","0.12"],["15%","0.15"],["18%","0.18"]] },
            { label: "Terminal",  val: terminalGrowth, set: setTerminalGrowth, opts: [["3%","0.03"],["4%","0.04"],["5%","0.05"]] },
            { label: "Years",     val: years,          set: setYears,          opts: [["7","7"],["10","10"],["15","15"]] },
          ].map(p => (
            <div key={p.label} className="flex items-center gap-1">
              <span className="text-[10px] text-muted-foreground">{p.label}</span>
              <select
                value={p.val}
                onChange={e => p.set(e.target.value)}
                className="text-[10px] rounded border border-border bg-card px-1 py-0.5 text-foreground focus:outline-none cursor-pointer"
              >
                {p.opts.map(([label, value]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </div>
          ))}
        </div>

        {isLoading ? (
          <div className="space-y-2">
            {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}
          </div>
        ) : isError || !data ? (
          <div className="rounded-lg border border-dashed border-amber-700/40 bg-amber-950/10 p-4 text-center">
            <p className="text-sm text-amber-300">Fundamental data not available</p>
            <p className="text-[11px] text-muted-foreground mt-1">Yahoo Finance may not have EPS or FCF data for this stock</p>
          </div>
        ) : (
          <>
            {/* Main implied growth result */}
            <div className="rounded-lg border bg-muted/20 p-4">
              <p className="text-[10px] text-muted-foreground mb-1">Implied Annual {data.earningsType} Growth ({data.years}yr horizon)</p>
              <div className="flex items-baseline gap-2 mb-2">
                <span className={`text-3xl font-bold tabular-nums ${gColor}`}>
                  {g != null ? `${g > 0 ? "+" : ""}${g.toFixed(1)}%` : "N/A"}
                </span>
                <span className="text-[10px] text-muted-foreground">per year</span>
              </div>
              {/* Gauge bar — scaled 0–30% */}
              <div className="h-2 w-full rounded-full bg-muted/40 overflow-hidden mb-2">
                <div
                  className={`h-full rounded-full transition-all ${
                    g == null ? "bg-muted" : g >= 25 ? "bg-rose-500" : g >= 15 ? "bg-amber-500" : g >= 8 ? "bg-emerald-500" : "bg-cyan-500"
                  }`}
                  style={{ width: g != null ? `${Math.min(100, Math.max(0, (g / 30) * 100))}%` : "0%" }}
                />
              </div>
              <p className={`text-[11px] ${gColor}`}>{gLabel}</p>
              <p className="text-[10px] text-muted-foreground/50 mt-1">
                Base {data.earningsType}: ₹{data.baseEarnings.toFixed(2)} · Discount: {data.discountRatePct}% · Terminal: {data.terminalGrowthPct}%
              </p>
            </div>

            {/* Scenario table */}
            <div>
              <p className="text-[10px] text-muted-foreground font-medium mb-2">Fair Value at Different Growth Assumptions</p>
              <div className="rounded-lg border overflow-hidden">
                <div className="grid grid-cols-3 bg-muted/30 px-3 py-1.5 text-[9px] text-muted-foreground font-medium">
                  <span>Scenario</span>
                  <span className="text-right">Fair Value</span>
                  <span className="text-right">vs Current</span>
                </div>
                <div className="divide-y divide-border">
                  {data.scenarios.map(s => {
                    const isActive = g != null && Math.abs(s.growthPct - g) < 5;
                    return (
                      <div key={s.label}
                        className={`grid grid-cols-3 px-3 py-2 ${isActive ? "bg-violet-950/20" : "hover:bg-muted/10"} transition-colors`}
                      >
                        <div className="flex items-center gap-1.5">
                          <span className={`text-[10px] font-medium ${scenarioColorMap[s.color]}`}>{s.label}</span>
                          <span className="text-[9px] text-muted-foreground/60">{s.growthPct}%</span>
                        </div>
                        <span className="text-right text-xs font-mono">₹{s.fairValue.toLocaleString("en-IN", { maximumFractionDigits: 0 })}</span>
                        <span className={`text-right text-xs font-medium tabular-nums ${s.upsidePct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                          {s.upsidePct > 0 ? "+" : ""}{s.upsidePct.toFixed(1)}%
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Fundamentals strip */}
            <div className="space-y-1.5 border-t pt-3">
              <p className="text-[10px] text-muted-foreground font-medium">Key Fundamentals</p>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                {[
                  { label: "Trailing EPS",  val: data.fundamentals.trailingEps    != null ? `₹${data.fundamentals.trailingEps.toFixed(2)}`        : "—" },
                  { label: "Forward EPS",   val: data.fundamentals.forwardEps     != null ? `₹${data.fundamentals.forwardEps.toFixed(2)}`         : "—" },
                  { label: "Trailing P/E",  val: data.fundamentals.trailingPE     != null ? `${data.fundamentals.trailingPE.toFixed(1)}x`         : "—" },
                  { label: "Forward P/E",   val: data.fundamentals.forwardPE      != null ? `${data.fundamentals.forwardPE.toFixed(1)}x`          : "—" },
                  { label: "PEG Ratio",     val: data.fundamentals.pegRatio       != null ? `${data.fundamentals.pegRatio.toFixed(2)}`            : "—" },
                  { label: "ROE",           val: fmtRoe(data.fundamentals.returnOnEquity) },
                  { label: "Debt/Equity",   val: data.fundamentals.debtToEquity   != null ? `${data.fundamentals.debtToEquity.toFixed(2)}x`       : "—" },
                  { label: "Rev Growth",    val: fmtPct(data.fundamentals.revenueGrowth)  },
                  { label: "P/B Ratio",     val: data.fundamentals.priceToBook    != null ? `${data.fundamentals.priceToBook.toFixed(2)}x`        : "—" },
                  { label: "Analyst Target",val: data.fundamentals.targetMeanPrice != null
                      ? `₹${data.fundamentals.targetMeanPrice.toFixed(0)} (${((data.fundamentals.targetMeanPrice - data.currentPrice) / data.currentPrice * 100).toFixed(1)}%)` : "—" },
                ].map(({ label, val }) => (
                  <div key={label} className="flex justify-between items-baseline gap-1">
                    <span className="text-[10px] text-muted-foreground shrink-0">{label}</span>
                    <span className="text-[10px] font-mono text-right truncate">{val}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Disclaimer */}
            <p className="text-[9px] text-muted-foreground/40 leading-relaxed">
              DCF uses two-stage model: {data.years}yr high-growth phase + Gordon Growth terminal value.
              Results are highly sensitive to discount and terminal growth rate assumptions.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function StockDetail() {
  const { symbol } = useParams<{ symbol: string }>();
  const [period, setPeriod] = useState<"1mo" | "3mo" | "6mo" | "1y">("3mo");
  const [chartTf, setChartTf] = useState<"D" | "W">("D");
  const [showVwap, setShowVwap] = useState(true);
  const [showAvwapPL, setShowAvwapPL] = useState(true);
  const [showAvwapSL, setShowAvwapSL] = useState(false);
  const [showBands, setShowBands] = useState(false);
  const [showEma20, setShowEma20] = useState(true);
  const [showEma50, setShowEma50] = useState(true);
  const [showEma200, setShowEma200] = useState(true);
  const [showSR, setShowSR] = useState(true);
  const [orderOpen, setOrderOpen] = useState(false);
  const [orderSide, setOrderSide] = useState<"BUY" | "SELL">("BUY");
  const [alertOpen, setAlertOpen] = useState(false);
  const [alertPrice, setAlertPrice] = useState("");
  const [alertCondition, setAlertCondition] = useState<"ABOVE" | "BELOW">("ABOVE");
  const [posCalcAccount, setPosCalcAccount] = useState("1000000");
  const [posCalcRisk, setPosCalcRisk] = useState("1");
  const tradingViewSymbol = useMemo(() => `NSE:${symbol}`, [symbol]);

  const { data, isLoading, isError } = useGetStock(symbol!, { period }, { query: { enabled: !!symbol, retry: false, refetchInterval: 30_000, staleTime: 15_000 } as any });
  const addToWatchlistMutation = useAddToWatchlist();

  const createAlertMutation = useMutation({
    mutationFn: async (body: { symbol: string; targetPrice: number; condition: "ABOVE" | "BELOW" }) => {
      const r = await fetch(`${BASE}/api/alerts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Failed to create alert");
      return d;
    },
    onSuccess: () => {
      toast.success(`Alert set for ${symbol} at ₹${alertPrice}`);
      setAlertOpen(false);
      setAlertPrice("");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const { data: newsData, isLoading: newsLoading } = useQuery<NewsData>({
    queryKey: ["news-stock", symbol],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/news/${symbol}`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    enabled: !!symbol,
    staleTime: 15 * 60 * 1000,
  });

  const { data: ofData, isLoading: ofLoading } = useQuery<OrderFlowData>({
    queryKey: ["orderflow", symbol, period],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/stocks/${symbol}/orderflow?period=${period}`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    enabled: !!symbol,
    staleTime: 10 * 60 * 1000,
  });

  // ── Broker live price status ───────────────────────────────────────────────
  const { data: liveStatus } = useQuery<{
    connected: boolean;
    wsReady: boolean;
    fyers?: { authorized: boolean; connected: boolean; wsReady: boolean };
  }>({
    queryKey: ["live-status"],
    queryFn: async () => { const r = await fetch(`${BASE}/api/live/status`); return r.json(); },
    refetchInterval: 30_000, staleTime: 10_000,
  });

  const isLive = liveStatus?.fyers?.authorized
    ? Boolean(liveStatus.fyers.connected && liveStatus.fyers.wsReady)
    : Boolean(liveStatus?.connected && liveStatus?.wsReady);
  const hasMarketData = Boolean(liveStatus?.fyers?.authorized || isLive);

  const { data: liveQuote } = useQuery<{
    lp: number; h: number | null; l: number | null; o: number | null;
    c: number | null; v: number | null; pc: number | null; ch: number | null;
    chp: number | null; provider?: string; isLive?: boolean;
  }>({
    queryKey: ["live-quote", symbol],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/live/quote/${symbol}`);
      if (!r.ok) throw new Error("no quote");
      return r.json();
    },
    enabled: !!symbol && hasMarketData,
    refetchInterval: 5_000,
    staleTime: 4_000,
  });

  const handleAddToWatchlist = () => {
    if (!symbol) return;
    addToWatchlistMutation.mutate({ data: { symbol } }, {
      onSuccess: () => toast.success(`${symbol} added to watchlist`),
      onError: () => toast.error("Failed to add to watchlist"),
    });
  };

  // Merge price bars with VWAP/orderflow data by date
  const chartData = useMemo(() => {
    if (!data) return [];
    const ofByDate = new Map<string, OFBar>();
    (ofData?.bars ?? []).forEach(b => ofByDate.set(b.date, b));
    const closes = data.history.map(d => d.close);
    const ema20vals  = computeEMA(closes, 20);
    const ema50vals  = computeEMA(closes, 50);
    const ema200vals = computeEMA(closes, 200);
    return data.history.map((d, i) => {
      const dateStr = d.date.split("T")[0];
      const of = ofByDate.get(dateStr);
      return {
        ...d, dateStr,
        isBullish: d.close >= d.open,
        ema20:  ema20vals[i],
        ema50:  ema50vals[i],
        ema200: ema200vals[i],
        vwap: of?.vwap ?? null,
        vwapUpper1: of?.vwapUpper1 ?? null,
        vwapLower1: of?.vwapLower1 ?? null,
        vwapUpper2: of?.vwapUpper2 ?? null,
        vwapLower2: of?.vwapLower2 ?? null,
        avwapPeriodLow: of?.avwapPeriodLow ?? null,
        avwapSwingLow: of?.avwapSwingLow ?? null,
        avwapSwingHigh: of?.avwapSwingHigh ?? null,
        delta: of?.delta ?? null,
        cumulativeDelta: of?.cumulativeDelta ?? null,
        buyVolume: of?.buyVolume ?? null,
        sellVolume: of?.sellVolume ?? null,
      };
    });
  }, [data, ofData]);

  // Weekly chart data: aggregate daily bars into weekly OHLCV + recompute EMAs
  const weeklyChartData = useMemo(() => {
    if (!data?.history?.length) return [];
    const wb = toWeeklyBars(data.history);
    const closes = wb.map(b => b.close);
    const ema20v  = computeEMA(closes, 20);
    const ema50v  = computeEMA(closes, 50);
    const ema200v = computeEMA(closes, 200);
    return wb.map((d, i) => ({
      ...d, dateStr: d.date.split("T")[0], isBullish: d.close >= d.open,
      ema20: ema20v[i], ema50: ema50v[i], ema200: ema200v[i],
      vwap: null, vwapUpper1: null, vwapLower1: null, vwapUpper2: null, vwapLower2: null,
      avwapPeriodLow: null, avwapSwingLow: null, avwapSwingHigh: null,
      delta: null, cumulativeDelta: null, buyVolume: null, sellVolume: null,
    }));
  }, [data?.history]);

  const displayChartData = chartTf === "W" ? weeklyChartData : chartData;
  const minLow  = useMemo(() => displayChartData.length ? Math.min(...displayChartData.map(d => d.low))  * 0.98 : 0, [displayChartData]);
  const maxHigh = useMemo(() => displayChartData.length ? Math.max(...displayChartData.map(d => d.high)) * 1.02 : 0, [displayChartData]);
  const srLevels = useMemo(() => detectSRLevels(displayChartData), [displayChartData]);

  // Volume profile sorted low→high for chart display
  const volProfileData = useMemo(() =>
    (ofData?.volumeProfile ?? []).slice().sort((a, b) => a.priceMid - b.priceMid),
    [ofData]
  );
  const maxProfileVol = useMemo(() => Math.max(...volProfileData.map(b => b.volume), 1), [volProfileData]);

  // Quick-fetch fallback for stocks not in the screener universe
  const { data: quickData, isLoading: quickLoading } = useQuery<{
    symbol: string; name: string; exchange: string; sector: string | null; inUniverse: boolean;
    currentPrice: number; change: number; changePct: number; volume: number;
    marketCap: number | null; high52w: number | null; low52w: number | null;
    history: Array<{ date: string; open: number; high: number; low: number; close: number; volume: number }>;
    indicators: Record<string, number | null> | null;
  }>({
    queryKey: ["quick-stock", symbol, period],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/stocks/${symbol}/quick?period=${period}`);
      if (!r.ok) throw new Error("Not found");
      return r.json();
    },
    enabled: !!symbol && (isError || (!isLoading && !data)),
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  if (isLoading || ((isError || !data) && quickLoading)) return (
    <div className="space-y-6">
      <Skeleton className="h-8 w-32" />
      <Skeleton className="h-[400px] w-full" />
    </div>
  );

  // Show lightweight view for non-universe stocks using quick-fetch
  if ((isError || !data) && quickData) {
    return <QuickStockView symbol={symbol!} quick={quickData} />;
  }

  if (!data) return <div className="p-8 text-muted-foreground text-center">Stock "{symbol}" not found. Try searching for a different symbol.</div>;

  const stock = data.stock;
  const vwap = ofData?.vwap;
  const rsi14 = stock.indicators?.rsi14 ?? null;
  const metrics = ofData?.metrics;

  return (
    <div className="space-y-6 pb-20">
      <div className="flex items-center text-sm text-muted-foreground mb-4">
        <Link href="/stocks" className="hover:text-primary flex items-center">
          <ArrowLeft className="h-4 w-4 mr-1" /> Back to list
        </Link>
      </div>

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-3xl font-bold tracking-tight">{stock.symbol}</h1>
            <Badge variant="outline">{stock.exchange}</Badge>
            <Badge variant="secondary">{stock.sector}</Badge>
            {stock.signalType && (
              <Badge variant={stock.signalType === "BULLISH" ? "default" : "destructive"}>
                {stock.setupName || stock.signalType}
              </Badge>
            )}
          </div>
          <p className="text-muted-foreground mt-1">{stock.name}</p>
        </div>
        <div className="flex items-center gap-4">
          <div className="text-right">
            <div className="flex items-center justify-end gap-2">
              <div className="text-3xl font-bold font-mono">
                ₹{liveQuote ? liveQuote.lp.toFixed(2) : stock.currentPrice.toFixed(2)}
              </div>
              {isLive && liveQuote?.isLive !== false ? (
                <span className="flex items-center gap-1 text-[10px] font-bold text-emerald-400 bg-emerald-950/50 border border-emerald-500/30 px-1.5 py-0.5 rounded-full">
                  <span className="animate-pulse h-1.5 w-1.5 bg-emerald-400 rounded-full inline-block" />
                  {liveQuote?.provider === "fyers" ? "FYERS LIVE" : "LIVE"}
                </span>
              ) : liveQuote?.provider === "fyers" ? (
                <span className="text-[10px] font-semibold text-amber-400 bg-amber-950/40 border border-amber-500/30 px-1.5 py-0.5 rounded-full">
                  LAST FYERS
                </span>
              ) : (
                <span title="Connect FYERS for live prices" className="text-[10px] text-muted-foreground/40 flex items-center gap-0.5">
                  <WifiOff className="h-3 w-3" />
                </span>
              )}
            </div>
            <PriceChange
              change={liveQuote?.ch ?? (liveQuote?.c !== null && liveQuote?.c !== undefined ? liveQuote.lp - liveQuote.c : stock.change)}
              changePct={liveQuote?.chp ?? stock.changePct}
              className="justify-end text-lg"
            />
            {liveQuote && (
              <div className="flex gap-3 text-[11px] text-muted-foreground justify-end mt-0.5">
                {liveQuote.o !== null && <span>O: ₹{liveQuote.o.toFixed(2)}</span>}
                {liveQuote.h !== null && <span className="text-emerald-400/80">H: ₹{liveQuote.h.toFixed(2)}</span>}
                {liveQuote.l !== null && <span className="text-rose-400/80">L: ₹{liveQuote.l.toFixed(2)}</span>}
              </div>
            )}
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex gap-2">
              <Button
                onClick={() => { setOrderSide("BUY"); setOrderOpen(true); }}
                className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5 h-9 px-3"
                size="sm"
              >
                <ShoppingCart className="h-3.5 w-3.5" />
                BUY
              </Button>
              <Button
                onClick={() => { setOrderSide("SELL"); setOrderOpen(true); }}
                className="bg-rose-600 hover:bg-rose-700 text-white gap-1.5 h-9 px-3"
                size="sm"
              >
                <ShoppingCart className="h-3.5 w-3.5" />
                SELL
              </Button>
            </div>
            <div className="flex gap-2">
              <Button onClick={handleAddToWatchlist} disabled={addToWatchlistMutation.isPending} variant="outline" size="sm" className="h-9 flex-1">
                {addToWatchlistMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookmarkPlus className="h-4 w-4 mr-2" />}
                Watch
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-9 px-3"
                title="Set price alert"
                onClick={() => {
                  const price = liveQuote?.lp ?? stock.currentPrice;
                  setAlertPrice(price.toFixed(2));
                  setAlertCondition("ABOVE");
                  setAlertOpen(true);
                }}
              >
                <Bell className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        <div className="lg:col-span-3 space-y-6">

          {/* ── Price Chart ─────────────────────────────────────────────── */}
          <Card>
            <CardHeader className="py-4 border-b">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-base">Price Chart</span>
                  {/* Overlay toggles */}
                  <div className="flex items-center gap-1 ml-2 flex-wrap">
                    <button onClick={() => setShowEma20(v => !v)}
                      className={`text-[10px] px-2 py-0.5 rounded border font-mono transition-all ${showEma20 ? "bg-yellow-500/20 text-yellow-400 border-yellow-500/40" : "text-muted-foreground border-border"}`}
                    >EMA20</button>
                    <button onClick={() => setShowEma50(v => !v)}
                      className={`text-[10px] px-2 py-0.5 rounded border font-mono transition-all ${showEma50 ? "bg-blue-500/20 text-blue-400 border-blue-500/40" : "text-muted-foreground border-border"}`}
                    >EMA50</button>
                    <button onClick={() => setShowEma200(v => !v)}
                      className={`text-[10px] px-2 py-0.5 rounded border font-mono transition-all ${showEma200 ? "bg-rose-500/20 text-rose-400 border-rose-500/40" : "text-muted-foreground border-border"}`}
                    >EMA200</button>
                    <span className="text-muted-foreground/30 mx-0.5">|</span>
                    <button
                      onClick={() => setShowVwap(v => !v)}
                      className={`text-[10px] px-2 py-0.5 rounded border font-mono transition-all ${showVwap ? "bg-purple-500/20 text-purple-400 border-purple-500/40" : "text-muted-foreground border-border"}`}
                    >VWAP</button>
                    <button
                      onClick={() => setShowAvwapPL(v => !v)}
                      className={`text-[10px] px-2 py-0.5 rounded border font-mono transition-all ${showAvwapPL ? "bg-orange-500/20 text-orange-400 border-orange-500/40" : "text-muted-foreground border-border"}`}
                    >AVWAP-L</button>
                    <button
                      onClick={() => setShowAvwapSL(v => !v)}
                      className={`text-[10px] px-2 py-0.5 rounded border font-mono transition-all ${showAvwapSL ? "bg-cyan-500/20 text-cyan-400 border-cyan-500/40" : "text-muted-foreground border-border"}`}
                    >AVWAP-S</button>
                    <button
                      onClick={() => setShowBands(v => !v)}
                      className={`text-[10px] px-2 py-0.5 rounded border font-mono transition-all ${showBands ? "bg-purple-500/10 text-purple-300 border-purple-500/30" : "text-muted-foreground border-border"}`}
                    >±σ</button>
                    <span className="text-muted-foreground/30 mx-0.5">|</span>
                    <button onClick={() => setShowSR(v => !v)}
                      className={`text-[10px] px-2 py-0.5 rounded border font-mono transition-all ${showSR ? "bg-slate-500/20 text-slate-300 border-slate-500/40" : "text-muted-foreground border-border"}`}
                    >S/R</button>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {/* D/W timeframe toggle */}
                  {(["D", "W"] as const).map(tf => (
                    <Button key={tf} variant={chartTf === tf ? "secondary" : "ghost"} size="sm"
                      onClick={() => setChartTf(tf)} className="h-7 px-2.5 text-xs font-mono">{tf}</Button>
                  ))}
                  <span className="text-muted-foreground/30 mx-0.5 text-xs">|</span>
                  {(["1mo", "3mo", "6mo", "1y"] as const).map(p => (
                    <Button key={p} variant={period === p ? "default" : "ghost"} size="sm"
                      onClick={() => setPeriod(p)} className="h-7 px-3 text-xs">{p}</Button>
                  ))}
                </div>
              </div>
              {/* Legend */}
              <div className="flex items-center gap-4 mt-2 text-[10px] text-muted-foreground flex-wrap">
                {showEma20  && <span className="flex items-center gap-1"><span className="inline-block w-6 h-0.5 bg-yellow-400"></span>EMA 20</span>}
                {showEma50  && <span className="flex items-center gap-1"><span className="inline-block w-6 h-0.5 bg-blue-400"></span>EMA 50</span>}
                {showEma200 && <span className="flex items-center gap-1"><span className="inline-block w-6 h-0.5 bg-rose-400"></span>EMA 200</span>}
                {showVwap && <span className="flex items-center gap-1"><span className="inline-block w-6 h-0.5 bg-purple-500"></span>VWAP</span>}
                {showAvwapPL && <span className="flex items-center gap-1"><span className="inline-block w-6 h-0.5 bg-orange-500"></span>AVWAP (Period Low)</span>}
                {showAvwapSL && <span className="flex items-center gap-1"><span className="inline-block w-6 h-0.5 bg-cyan-500"></span>AVWAP (Swing Low)</span>}
                {showBands && <span className="flex items-center gap-1"><span className="inline-block w-6 h-0.5 border-t border-dashed border-purple-500/50"></span>VWAP ±1σ / ±2σ</span>}
                {showSR && <span className="flex items-center gap-1"><span className="inline-block w-3 h-0.5 bg-emerald-500/60"></span><span className="inline-block w-3 h-0.5 bg-rose-500/60"></span>S/R Levels</span>}
              </div>
            </CardHeader>
            <CardContent className="pt-4">
              <div className="h-[380px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={displayChartData} margin={{ top: 5, right: 30, left: 10, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                    <XAxis dataKey="dateStr" tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
                      tickLine={false} axisLine={false} minTickGap={30} />
                    <YAxis domain={[minLow, maxHigh]}
                      tickFormatter={(v) => `₹${v.toFixed(0)}`}
                      tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
                      tickLine={false} axisLine={false} orientation="right" />
                    <RechartsTooltip content={<PriceTooltip />} />

                    {/* Proper OHLC candlesticks with wicks */}
                    <Customized component={CandlestickLayer} />

                    {/* EMA overlays */}
                    {showEma20  && <Line type="monotone" dataKey="ema20"  stroke="#eab308" dot={false} strokeWidth={1.5} activeDot={false} connectNulls />}
                    {showEma50  && <Line type="monotone" dataKey="ema50"  stroke="#3b82f6" dot={false} strokeWidth={1.5} activeDot={false} connectNulls />}
                    {showEma200 && <Line type="monotone" dataKey="ema200" stroke="#f43f5e" dot={false} strokeWidth={2}   activeDot={false} connectNulls />}

                    {/* VWAP bands (±2σ) */}
                    {showBands && showVwap && (
                      <>
                        <Line type="monotone" dataKey="vwapUpper2" stroke="rgba(139,92,246,0.2)" dot={false} strokeWidth={1} strokeDasharray="2 4" activeDot={false} connectNulls />
                        <Line type="monotone" dataKey="vwapLower2" stroke="rgba(139,92,246,0.2)" dot={false} strokeWidth={1} strokeDasharray="2 4" activeDot={false} connectNulls />
                        <Line type="monotone" dataKey="vwapUpper1" stroke="rgba(139,92,246,0.35)" dot={false} strokeWidth={1} strokeDasharray="3 3" activeDot={false} connectNulls />
                        <Line type="monotone" dataKey="vwapLower1" stroke="rgba(139,92,246,0.35)" dot={false} strokeWidth={1} strokeDasharray="3 3" activeDot={false} connectNulls />
                      </>
                    )}

                    {/* VWAP line */}
                    {showVwap && (
                      <Line type="monotone" dataKey="vwap" stroke="#a78bfa" dot={false} strokeWidth={2} activeDot={false} connectNulls />
                    )}

                    {/* AVWAP – Period Low */}
                    {showAvwapPL && (
                      <Line type="monotone" dataKey="avwapPeriodLow" stroke="#fb923c" dot={false} strokeWidth={1.5} strokeDasharray="6 3" activeDot={false} connectNulls={false} />
                    )}

                    {/* AVWAP – Swing Low */}
                    {showAvwapSL && (
                      <Line type="monotone" dataKey="avwapSwingLow" stroke="#22d3ee" dot={false} strokeWidth={1.5} strokeDasharray="6 3" activeDot={false} connectNulls={false} />
                    )}
                    {showAvwapSL && (
                      <Line type="monotone" dataKey="avwapSwingHigh" stroke="#f43f5e" dot={false} strokeWidth={1.5} strokeDasharray="6 3" activeDot={false} connectNulls={false} />
                    )}

                    {/* S/R levels */}
                    {showSR && srLevels.map((lvl, i) => (
                      <ReferenceLine key={`sr-${i}`} y={lvl.price}
                        stroke={lvl.type === "resistance" ? "rgba(248,113,113,0.65)" : "rgba(74,222,128,0.65)"}
                        strokeWidth={lvl.strength > 1 ? 1.5 : 1}
                        strokeDasharray={lvl.strength > 1 ? "none" : "4 3"}
                        label={{
                          value: `${lvl.type === "resistance" ? `R${i + 1}` : `S${i + 1}`} ₹${lvl.price.toFixed(0)}`,
                          position: lvl.type === "resistance" ? "insideTopRight" : "insideBottomRight",
                          fill: lvl.type === "resistance" ? "#f87171" : "#4ade80",
                          fontSize: 9,
                        }}
                      />
                    ))}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              {/* Volume sub-chart */}
              <div className="h-[72px] w-full mt-1">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={displayChartData} margin={{ top: 0, right: 30, left: 10, bottom: 0 }}>
                    <XAxis dataKey="dateStr" hide />
                    <YAxis hide />
                    <RechartsTooltip
                      content={({ active, payload, label }) => active && payload?.length ? (
                        <div className="bg-popover border border-border px-2 py-1 rounded text-xs font-mono">
                          <p className="text-muted-foreground">{label}</p>
                          <p>Vol: {fmtVol(payload[0]?.value as number)}</p>
                        </div>
                      ) : null}
                    />
                    <Bar dataKey="volume" maxBarSize={10}>
                      {displayChartData.map((d, i) => (
                        <Cell key={i} fill={d.isBullish ? "rgba(34,197,94,0.55)" : "rgba(239,68,68,0.55)"} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
                <p className="text-[9px] text-muted-foreground text-right pr-8 -mt-1">Volume</p>
              </div>
            </CardContent>
          </Card>

          {/* ── Order Flow Panel ─────────────────────────────────────────── */}
          <Card>
            <CardHeader className="pb-2 border-b">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-primary" />
                  <span className="font-semibold text-base">Order Flow & Volume Analysis</span>
                </div>
                {metrics && (
                  <div className="flex items-center gap-3 text-xs">
                    <span className="text-emerald-400 font-mono">Buy {metrics.buyPressurePct.toFixed(0)}%</span>
                    <span className="text-rose-400 font-mono">Sell {(100 - metrics.buyPressurePct).toFixed(0)}%</span>
                    <span className={`font-bold uppercase ${biasColor(metrics.orderFlowBias)}`}>{metrics.orderFlowBias}</span>
                  </div>
                )}
              </div>
            </CardHeader>
            <CardContent className="pt-4">
              {ofLoading ? (
                <div className="space-y-2">{[...Array(3)].map((_, i) => <Skeleton key={i} className="h-16" />)}</div>
              ) : !ofData ? (
                <div className="text-center py-8 text-sm text-muted-foreground">Order flow data unavailable</div>
              ) : (
                <Tabs defaultValue="delta">
                  <TabsList className="mb-4">
                    <TabsTrigger value="delta" className="text-xs gap-1.5"><BarChart3 className="h-3 w-3" />Volume Delta</TabsTrigger>
                    <TabsTrigger value="cumdelta" className="text-xs gap-1.5"><Activity className="h-3 w-3" />Cumulative Delta</TabsTrigger>
                    <TabsTrigger value="profile" className="text-xs gap-1.5"><BarChart3 className="h-3 w-3" />Volume Profile</TabsTrigger>
                  </TabsList>

                  {/* Volume Delta */}
                  <TabsContent value="delta">
                    <p className="text-xs text-muted-foreground mb-3">
                      Estimated buying vs selling pressure per bar. Green = net buying, Red = net selling.
                      Calculated as: Buy Vol = V × (C−L)/(H−L)
                    </p>
                    <div className="h-[260px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart data={chartData} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                          <XAxis dataKey="dateStr" tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 10 }}
                            tickLine={false} axisLine={false} minTickGap={30} />
                          <YAxis tickFormatter={fmtVol} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 10 }}
                            tickLine={false} axisLine={false} orientation="right" />
                          <RechartsTooltip content={<DeltaTooltip />} />
                          <ReferenceLine y={0} stroke="hsl(var(--border))" strokeWidth={1} />
                          <Bar dataKey="delta" barSize={5}>
                            {chartData.map((entry, i) => (
                              <Cell key={`d-${i}`} fill={(entry.delta ?? 0) >= 0 ? "rgba(34,197,94,0.75)" : "rgba(239,68,68,0.75)"} />
                            ))}
                          </Bar>
                        </ComposedChart>
                      </ResponsiveContainer>
                    </div>
                  </TabsContent>

                  {/* Cumulative Delta */}
                  <TabsContent value="cumdelta">
                    <p className="text-xs text-muted-foreground mb-3">
                      Running total of volume delta. Rising = sustained buying pressure. Divergence from price = potential reversal signal.
                    </p>
                    <div className="h-[260px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart data={chartData} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                          <XAxis dataKey="dateStr" tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 10 }}
                            tickLine={false} axisLine={false} minTickGap={30} />
                          <YAxis tickFormatter={fmtVol} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 10 }}
                            tickLine={false} axisLine={false} orientation="right" />
                          <RechartsTooltip
                            formatter={(val: number) => [`${val >= 0 ? "+" : ""}${fmtVol(val)}`, "Cum. Delta"]}
                            labelFormatter={(l) => l}
                            contentStyle={{ background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 6, fontSize: 11 }}
                          />
                          <ReferenceLine y={0} stroke="hsl(var(--border))" strokeWidth={1} />
                          <defs>
                            <linearGradient id="cdGradient" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#a78bfa" stopOpacity={0.3} />
                              <stop offset="95%" stopColor="#a78bfa" stopOpacity={0.02} />
                            </linearGradient>
                          </defs>
                          <Area type="monotone" dataKey="cumulativeDelta" stroke="#a78bfa" strokeWidth={2}
                            fill="url(#cdGradient)" dot={false} connectNulls />
                        </ComposedChart>
                      </ResponsiveContainer>
                    </div>
                  </TabsContent>

                  {/* Volume Profile */}
                  <TabsContent value="profile">
                    <p className="text-xs text-muted-foreground mb-3">
                      Volume distribution across price levels. <span className="text-amber-400">■ POC</span> = highest volume node.{" "}
                      <span className="text-blue-400">■ Value Area</span> = 70% of total volume. Support/resistance clusters here.
                    </p>
                    <div className="h-[340px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={volProfileData}
                          layout="vertical"
                          margin={{ top: 5, right: 20, left: 55, bottom: 5 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="hsl(var(--border))" />
                          <XAxis type="number" tickFormatter={fmtVol}
                            tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 10 }}
                            tickLine={false} axisLine={false} />
                          <YAxis type="category" dataKey="priceMid"
                            tickFormatter={(v) => `₹${parseFloat(v).toFixed(0)}`}
                            tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 9 }}
                            tickLine={false} axisLine={false} width={50} />
                          <RechartsTooltip
                            formatter={(val: number, _: string, props: any) => {
                              const bucket = props.payload;
                              const pct = ((val / maxProfileVol) * 100).toFixed(0);
                              return [`${fmtVol(val)} (${pct}%)`, bucket.isPoc ? "POC" : bucket.isValueArea ? "Value Area" : "Volume"];
                            }}
                            labelFormatter={(v) => `₹${parseFloat(v).toFixed(2)}`}
                            contentStyle={{ background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 6, fontSize: 11 }}
                          />
                          <Bar dataKey="volume" barSize={10} radius={[0, 2, 2, 0]}>
                            {volProfileData.map((b, i) => (
                              <Cell key={`vp-${i}`}
                                fill={b.isPoc ? "#f59e0b" : b.isValueArea ? "rgba(96,165,250,0.65)" : "rgba(100,116,139,0.45)"}
                              />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </TabsContent>
                </Tabs>
              )}
            </CardContent>
          </Card>

          {/* ── Trade Analysis ───────────────────────────────────────────── */}
          <Card>
            <CardHeader><span className="font-semibold text-base">Trade Analysis</span></CardHeader>
            <CardContent>
              {data.analysis ? (
                <div className="text-sm text-muted-foreground whitespace-pre-wrap">{data.analysis}</div>
              ) : (
                <div className="text-sm text-muted-foreground text-center py-8">
                  No high-conviction swing setup detected currently. Monitor for RSI extremes or EMA crossovers.
                </div>
              )}
            </CardContent>
          </Card>

        </div>

        {/* ── Right Sidebar ─────────────────────────────────────────────── */}
        <div className="space-y-6">

          {/* Key Levels */}
          <Card>
            <CardHeader><span className="font-semibold text-base">Key Levels</span></CardHeader>
            <CardContent className="space-y-4">
              {[
                { label: "Target", val: data.targetPrice, color: "text-green-500" },
                { label: "Support", val: data.supportLevel, color: "" },
                { label: "Resistance", val: data.resistanceLevel, color: "" },
                { label: "Stop Loss", val: data.stopLoss, color: "text-red-500" },
              ].map(({ label, val, color }) => (
                <div key={label} className="flex justify-between items-center border-b pb-2 last:border-0 last:pb-0">
                  <span className="text-muted-foreground text-sm">{label}</span>
                  <span className={`font-mono font-bold text-sm ${color}`}>{val ? `₹${val.toFixed(2)}` : "—"}</span>
                </div>
              ))}
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground text-sm">Risk/Reward</span>
                <span className="font-mono font-medium text-primary text-sm">
                  {data.riskRewardRatio ? `1:${data.riskRewardRatio.toFixed(1)}` : "—"}
                </span>
              </div>
            </CardContent>
          </Card>

          {/* Position Size Calculator */}
          {data && data.currentPrice != null && (() => {
            const entry = liveQuote?.lp ?? data.currentPrice;
            const sl = data.stopLoss;
            const account = parseFloat(posCalcAccount) || 0;
            const riskPct = parseFloat(posCalcRisk) || 1;
            const riskAmt = account * (riskPct / 100);
            const riskPerShare = sl && sl < entry ? entry - sl : null;
            const shares = riskPerShare && riskPerShare > 0 ? Math.floor(riskAmt / riskPerShare) : null;
            const capital = shares ? shares * entry : null;
            const capPct = capital && account ? (capital / account) * 100 : null;
            return (
              <Card>
                <CardHeader className="pb-2">
                  <div className="flex items-center gap-2">
                    <Calculator className="h-4 w-4 text-amber-400" />
                    <span className="font-semibold text-base">Position Sizer</span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="text-xs text-muted-foreground">Account (₹)</label>
                      <Input
                        className="h-8 text-xs font-mono"
                        type="number"
                        value={posCalcAccount}
                        onChange={e => setPosCalcAccount(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs text-muted-foreground">Risk %</label>
                      <Input
                        className="h-8 text-xs font-mono"
                        type="number"
                        step="0.25"
                        min="0.1"
                        max="5"
                        value={posCalcRisk}
                        onChange={e => setPosCalcRisk(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between items-center">
                      <span className="text-muted-foreground">Entry</span>
                      <span className="font-mono">₹{(entry ?? 0).toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-muted-foreground">Stop Loss</span>
                      <span className="font-mono text-rose-400">{sl ? `₹${sl.toFixed(2)}` : "—"}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-muted-foreground">Risk per share</span>
                      <span className="font-mono">{riskPerShare ? `₹${riskPerShare.toFixed(2)}` : "—"}</span>
                    </div>
                    <div className="flex justify-between items-center border-t pt-1.5 mt-1">
                      <span className="text-muted-foreground">Max risk (₹)</span>
                      <span className="font-mono text-rose-400">₹{riskAmt.toLocaleString("en-IN", { maximumFractionDigits: 0 })}</span>
                    </div>
                  </div>
                  {shares != null ? (
                    <div className={`rounded-md p-2.5 text-center space-y-0.5 ${(capPct ?? 0) > 30 ? "bg-amber-950/30 border border-amber-500/20" : "bg-emerald-950/30 border border-emerald-500/20"}`}>
                      <div className="text-2xl font-bold font-mono text-primary">{shares.toLocaleString("en-IN")}</div>
                      <div className="text-xs text-muted-foreground">shares</div>
                      <div className="text-xs font-mono">
                        Capital: ₹{capital!.toLocaleString("en-IN", { maximumFractionDigits: 0 })}
                        <span className={`ml-1 ${(capPct ?? 0) > 30 ? "text-amber-400" : "text-muted-foreground"}`}>({capPct?.toFixed(1)}%)</span>
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs text-muted-foreground text-center py-1">
                      {sl ? "Stop loss must be below entry price" : "No stop loss set for this stock"}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })()}

          {/* VWAP Analysis */}
          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-purple-400" />
                <span className="font-semibold text-base">VWAP Analysis</span>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {ofLoading ? (
                <div className="space-y-2">{[...Array(5)].map((_, i) => <Skeleton key={i} className="h-6" />)}</div>
              ) : !vwap ? (
                <p className="text-xs text-muted-foreground text-center py-2">Loading…</p>
              ) : (
                <>
                  <div className="flex justify-between items-center border-b pb-2">
                    <span className="text-muted-foreground text-sm">VWAP</span>
                    <div className="text-right">
                      <div className="font-mono text-sm text-purple-400">₹{vwap.current.toFixed(2)}</div>
                      <div className={`text-[10px] font-mono ${vwap.aboveVwap ? "text-emerald-400" : "text-rose-400"}`}>
                        VWAP dev {vwap.aboveVwap ? "▲" : "▼"} {Math.abs(vwap.distancePct ?? 0).toFixed(2)}% {vwap.aboveVwap ? "above" : "below"}
                      </div>
                    </div>
                  </div>
                  {rsi14 != null && (
                    <div className="flex justify-between items-center border-b pb-2">
                      <span className="text-muted-foreground text-sm">RSI (14)</span>
                      <RsiBadge value={rsi14} />
                    </div>
                  )}
                  <div className="flex justify-between items-center border-b pb-2">
                    <span className="text-muted-foreground text-sm">RSI (14)</span>
                    <RsiBadge value={stock.indicators.rsi14} />
                  </div>
                  <div className="flex justify-between items-center border-b pb-2">
                    <span className="text-muted-foreground text-sm">VWAP Slope</span>
                    <span className="text-sm capitalize">
                      {vwap.slope}{slopeIcon(vwap.slope)}
                    </span>
                  </div>
                  <div className="flex justify-between items-center border-b pb-2">
                    <div>
                      <div className="text-muted-foreground text-sm">AVWAP (Period Low)</div>
                      <div className="text-[10px] text-muted-foreground/60">from {ofData?.avwapPeriodLow.anchorDate}</div>
                    </div>
                    <div className="text-right">
                      {ofData?.avwapPeriodLow.current ? (
                        <>
                          <div className="font-mono text-sm text-orange-400">₹{ofData.avwapPeriodLow.current.toFixed(2)}</div>
                          <div className={`text-[10px] font-mono ${ofData.avwapPeriodLow.aboveAvwap ? "text-emerald-400" : "text-rose-400"}`}>
                            {ofData.avwapPeriodLow.aboveAvwap ? "▲" : "▼"} {Math.abs(ofData.avwapPeriodLow.distancePct ?? 0).toFixed(2)}%
                          </div>
                        </>
                      ) : <span className="text-muted-foreground text-sm">—</span>}
                    </div>
                  </div>
                  <div className="flex justify-between items-center border-b pb-2">
                    <div>
                      <div className="text-muted-foreground text-sm">AVWAP (Swing Low)</div>
                      <div className="text-[10px] text-muted-foreground/60">from {ofData?.avwapSwingLow.anchorDate}</div>
                    </div>
                    <div className="text-right">
                      {ofData?.avwapSwingLow.current ? (
                        <>
                          <div className="font-mono text-sm text-cyan-400">₹{ofData.avwapSwingLow.current.toFixed(2)}</div>
                          <div className={`text-[10px] font-mono ${ofData.avwapSwingLow.aboveAvwap ? "text-emerald-400" : "text-rose-400"}`}>
                            {ofData.avwapSwingLow.aboveAvwap ? "▲" : "▼"} {Math.abs(ofData.avwapSwingLow.distancePct ?? 0).toFixed(2)}%
                          </div>
                        </>
                      ) : <span className="text-muted-foreground text-sm">—</span>}
                    </div>
                  </div>
                  <div className="flex justify-between items-center border-b pb-2">
                    <div>
                      <div className="text-muted-foreground text-sm">AVWAP (Swing High)</div>
                      <div className="text-[10px] text-muted-foreground/60">from {ofData?.avwapSwingHigh.anchorDate}</div>
                    </div>
                    <div className="text-right">
                      {ofData?.avwapSwingHigh.current ? (
                        <>
                          <div className="font-mono text-sm text-rose-400">₹{ofData.avwapSwingHigh.current.toFixed(2)}</div>
                          <div className={`text-[10px] font-mono ${ofData.avwapSwingHigh.aboveAvwap ? "text-emerald-400" : "text-rose-400"}`}>
                            {ofData.avwapSwingHigh.aboveAvwap ? "▲" : "▼"} {Math.abs(ofData.avwapSwingHigh.distancePct ?? 0).toFixed(2)}%
                          </div>
                        </>
                      ) : <span className="text-muted-foreground text-sm">—</span>}
                    </div>
                  </div>
                  <div className="flex justify-between items-center border-b pb-2">
                    <span className="text-muted-foreground text-sm">VWAP Signal</span>
                    <Badge variant={metrics?.vwapSignal === "BULLISH" ? "default" : metrics?.vwapSignal === "BEARISH" ? "destructive" : "secondary"}>
                      {metrics?.vwapSignal ?? "—"}
                    </Badge>
                  </div>
                  <div className="flex justify-between items-center border-b pb-2">
                    <span className="text-muted-foreground text-sm">Order Flow</span>
                    <span className={`font-bold text-sm ${biasColor(metrics?.orderFlowBias ?? "")}`}>{metrics?.orderFlowBias ?? "—"}</span>
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span className="text-emerald-400">Buy {metrics?.buyPressurePct.toFixed(0)}%</span>
                      <span className="text-rose-400">Sell {(100 - (metrics?.buyPressurePct ?? 50)).toFixed(0)}%</span>
                    </div>
                    <div className="h-2 bg-muted rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 rounded-full"
                        style={{ width: `${metrics?.buyPressurePct ?? 50}%` }}
                      />
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {/* Indicators */}
          <Card>
            <CardHeader><span className="font-semibold text-base">Indicators</span></CardHeader>
            <CardContent className="space-y-4">
              <div className="flex justify-between items-center border-b pb-2">
                <span className="text-muted-foreground text-sm">RSI (14)</span>
                <RsiBadge value={stock.indicators.rsi14} />
              </div>
              <div className="flex justify-between items-center border-b pb-2">
                <span className="text-muted-foreground text-sm">MACD</span>
                <span className={`font-mono text-sm ${stock.indicators.macdHistogram && stock.indicators.macdHistogram > 0 ? "text-green-500" : "text-red-500"}`}>
                  {stock.indicators.macdLine?.toFixed(2) ?? "—"}
                </span>
              </div>
              <div className="flex justify-between items-center border-b pb-2">
                <span className="text-muted-foreground text-sm">ADX (14)</span>
                <span className="font-mono text-sm">{stock.indicators.adx14?.toFixed(2) ?? "—"}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground text-sm">Volume Ratio</span>
                <span className="font-mono text-sm">{stock.indicators.volumeRatio?.toFixed(1) ?? "—"}x</span>
              </div>
            </CardContent>
          </Card>

          {/* Risk Calculator */}
          <RiskOverlay
            symbol={stock.symbol}
            currentPrice={liveQuote?.lp ?? stock.currentPrice}
            stopLoss={data.stopLoss ?? undefined}
          />

          {/* Moving Averages */}
          <Card>
            <CardHeader><span className="font-semibold text-base">Moving Averages</span></CardHeader>
            <CardContent className="space-y-4">
              {[
                { label: "EMA 20", val: stock.indicators.ema20 },
                { label: "EMA 50", val: stock.indicators.ema50 },
                { label: "EMA 200", val: stock.indicators.ema200 },
              ].map(({ label, val }) => (
                <div key={label} className="flex justify-between items-center border-b pb-2 last:border-0 last:pb-0">
                  <span className="text-muted-foreground text-sm">{label}</span>
                  <span className="font-mono text-sm">{val ? `₹${val.toFixed(2)}` : "—"}</span>
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Reverse DCF Valuation */}
          <ReverseDcfCard symbol={stock.symbol} />
        </div>
      </div>

      <OrderDialog
        open={orderOpen}
        onClose={() => setOrderOpen(false)}
        symbol={stock.symbol}
        name={stock.name}
        currentPrice={liveQuote?.lp ?? stock.currentPrice}
        suggestedTarget={data.targetPrice ?? undefined}
        suggestedStop={data.stopLoss ?? undefined}
        defaultSide={orderSide}
      />

      <Dialog open={alertOpen} onOpenChange={setAlertOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-primary" />
              Set Price Alert — {stock.symbol}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label>Condition</Label>
              <Select value={alertCondition} onValueChange={v => setAlertCondition(v as "ABOVE" | "BELOW")}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ABOVE">Price rises above</SelectItem>
                  <SelectItem value="BELOW">Price falls below</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Target Price (₹)</Label>
              <Input
                type="number"
                step="0.05"
                value={alertPrice}
                onChange={e => setAlertPrice(e.target.value)}
                placeholder="Enter price…"
                className="font-mono"
              />
              <p className="text-xs text-muted-foreground">
                Current: ₹{(liveQuote?.lp ?? stock.currentPrice).toFixed(2)}
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAlertOpen(false)}>Cancel</Button>
            <Button
              onClick={() => {
                const price = parseFloat(alertPrice);
                if (!price || isNaN(price)) return toast.error("Enter a valid price");
                createAlertMutation.mutate({ symbol: stock.symbol, targetPrice: price, condition: alertCondition });
              }}
              disabled={createAlertMutation.isPending}
            >
              {createAlertMutation.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Bell className="h-4 w-4 mr-2" />}
              Set Alert
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
