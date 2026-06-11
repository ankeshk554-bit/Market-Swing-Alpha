import React, { useState, useMemo, useCallback } from "react";
import { useListScreenerPresets, useRunScreener, ScreenerCriteria, useAddToWatchlist } from "@workspace/api-client-react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { MarketRegimeBanner, useRegime } from "@/components/market-regime-banner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Link } from "wouter";
import { PriceChange } from "@/components/price-change";
import { RsiBadge } from "@/components/rsi-badge";
import {
  Play, Loader2, Filter, TrendingUp, TrendingDown, Minus,
  Activity, RefreshCw, ArrowUpDown, ArrowUp, ArrowDown, BarChart2,
  CheckCircle2, XCircle, MinusCircle, Info, ShieldCheck, Target,
  Bookmark, BookmarkCheck, Bell,
} from "lucide-react";
import { toast } from "sonner";
import { ScreenerChartPanel } from "@/components/screener-chart-panel";
import { RrHeatmap } from "@/components/rr-heatmap";
import { OrderDialog } from "@/components/order-dialog";
import {
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger,
} from "@/components/ui/tooltip";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

// ─── Types ────────────────────────────────────────────────────────────────────

interface VWAPEntry {
  symbol: string; name: string; sector: string; exchange: string;
  currentPrice: number;
  vwap: number; vwapUpper1: number; vwapLower1: number;
  distancePct: number; aboveVwap: boolean;
  slope: "rising" | "falling" | "flat";
  orderFlowBias: "BUYING" | "SELLING" | "BALANCED";
  buyPressurePct: number;
  vwapSignal: "BULLISH" | "NEUTRAL" | "BEARISH";
  avwapPeriodLow: number | null;
  avwapPeriodLowDist: number | null;
  score: number;
  // Multi-timeframe VWAP alignment
  weeklyVwap: number | null;
  monthlyVwap: number | null;
  aboveWeeklyVwap: boolean | null;
  aboveMonthlyVwap: boolean | null;
  mtfAlignment: "FULL" | "PARTIAL" | "NONE";
  mtfScore: number;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function SlopeIcon({ slope }: { slope: string }) {
  if (slope === "rising") return <TrendingUp className="h-3.5 w-3.5 text-emerald-400 inline" />;
  if (slope === "falling") return <TrendingDown className="h-3.5 w-3.5 text-rose-400 inline" />;
  return <Minus className="h-3.5 w-3.5 text-slate-400 inline" />;
}

function BiasChip({ bias }: { bias: string }) {
  const cls = bias === "BUYING"
    ? "bg-emerald-950/60 text-emerald-400 border-emerald-500/30"
    : bias === "SELLING"
    ? "bg-rose-950/60 text-rose-400 border-rose-500/30"
    : "bg-slate-800/60 text-slate-400 border-slate-600/30";
  return <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${cls}`}>{bias}</span>;
}

function VwapSignalBadge({ signal }: { signal: string }) {
  return (
    <Badge variant={signal === "BULLISH" ? "default" : signal === "BEARISH" ? "destructive" : "secondary"} className="text-[10px]">
      {signal}
    </Badge>
  );
}

function WatchButton({ symbol, exchange = "NSE" }: { symbol: string; exchange?: "NSE" | "BSE" }) {
  const [added, setAdded] = useState(false);
  const addMutation = useAddToWatchlist();

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (added || addMutation.isPending) return;
    addMutation.mutate(
      { data: { symbol, exchange } },
      {
        onSuccess: () => {
          setAdded(true);
          toast.success(`${symbol} added to watchlist`);
        },
        onError: () => toast.error(`Failed to add ${symbol}`),
      }
    );
  };

  return (
    <Button
      size="sm"
      variant="ghost"
      className={`h-6 px-2 text-[10px] gap-1 ${added ? "text-emerald-400 hover:text-emerald-400" : "text-muted-foreground hover:text-primary"}`}
      onClick={handleClick}
      disabled={addMutation.isPending}
      title={added ? "In watchlist" : "Add to watchlist"}
    >
      {addMutation.isPending
        ? <Loader2 className="h-3 w-3 animate-spin" />
        : added
        ? <BookmarkCheck className="h-3 w-3" />
        : <Bookmark className="h-3 w-3" />}
    </Button>
  );
}

function AlertButton({ symbol, currentPrice, quickPrice, quickLabel }: {
  symbol: string;
  currentPrice: number;
  quickPrice?: number;
  quickLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState("");
  const [condition, setCondition] = useState<"ABOVE" | "BELOW">("ABOVE");

  const mutation = useMutation({
    mutationFn: async (payload: { symbol: string; targetPrice: number; condition: "ABOVE" | "BELOW" }) => {
      const r = await fetch(`${BASE}/api/alerts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Failed to create alert");
      return d;
    },
    onSuccess: () => {
      toast.success(`Alert set for ${symbol} at ₹${price}`);
      setOpen(false);
      setPrice("");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const handleOpen = (e: React.MouseEvent, prefill?: number) => {
    e.stopPropagation();
    const p = prefill ?? currentPrice;
    setPrice(p.toFixed(2));
    setCondition(p >= currentPrice ? "ABOVE" : "BELOW");
    setOpen(true);
  };

  const handleSubmit = () => {
    const p = parseFloat(price);
    if (!p || p <= 0) return toast.error("Enter a valid price");
    mutation.mutate({ symbol, targetPrice: p, condition });
  };

  return (
    <>
      <div className="flex items-center gap-0.5">
        <Button
          size="sm"
          variant="ghost"
          className="h-6 px-2 text-[10px] gap-1 text-muted-foreground hover:text-amber-400"
          onClick={e => handleOpen(e)}
          title="Set price alert"
        >
          <Bell className="h-3 w-3" />
          Alert
        </Button>
        {quickPrice !== undefined && quickLabel && (
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-1.5 text-[9px] text-muted-foreground/60 hover:text-amber-400/80 border border-dashed border-muted-foreground/20 hover:border-amber-500/30"
            onClick={e => handleOpen(e, quickPrice)}
            title={`Quick alert at ${quickLabel} (₹${quickPrice.toFixed(2)})`}
          >
            @{quickLabel}
          </Button>
        )}
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-sm" onClick={e => e.stopPropagation()}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-amber-400" />
              Set Alert — {symbol}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="flex items-center justify-between text-sm text-muted-foreground">
              <span>Current price</span>
              <span className="font-mono font-medium text-foreground">₹{currentPrice.toFixed(2)}</span>
            </div>
            <div className="space-y-1.5">
              <Label>Condition</Label>
              <Select value={condition} onValueChange={v => setCondition(v as "ABOVE" | "BELOW")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ABOVE">Price goes ABOVE</SelectItem>
                  <SelectItem value="BELOW">Price goes BELOW</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Target price (₹)</Label>
              <Input
                type="number"
                placeholder="e.g. 1500.00"
                value={price}
                onChange={e => setPrice(e.target.value)}
                step="0.05"
              />
            </div>
            {price && parseFloat(price) > 0 && (
              <div className={`text-xs px-3 py-2 rounded-md ${
                condition === "ABOVE"
                  ? "bg-emerald-950/40 text-emerald-400 border border-emerald-500/20"
                  : "bg-rose-950/40 text-rose-400 border border-rose-500/20"
              }`}>
                Alert when {symbol} goes {condition} ₹{parseFloat(price).toFixed(2)}
                {" "}({condition === "ABOVE" ? "+" : ""}{((parseFloat(price) - currentPrice) / currentPrice * 100).toFixed(1)}% from current)
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              onClick={handleSubmit}
              disabled={mutation.isPending || !price || parseFloat(price) <= 0}
              className="gap-2"
            >
              {mutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bell className="h-4 w-4" />}
              Set Alert
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ScoreBar({ score }: { score: number }) {
  // score range roughly -4 to +5 (with MTF bonus)
  const pct = Math.max(0, Math.min(100, ((score + 4) / 9) * 100));
  const color = score >= 3 ? "bg-emerald-400" : score >= 1 ? "bg-emerald-600" : score >= -1 ? "bg-blue-500" : score >= -3 ? "bg-amber-500" : "bg-rose-500";
  return (
    <div className="flex items-center gap-1.5">
      <div className="w-16 h-1.5 bg-muted rounded-full overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-[10px] font-mono text-muted-foreground">{score > 0 ? "+" : ""}{score}</span>
    </div>
  );
}

// ─── Score breakdown tooltip ─────────────────────────────────────────────────

interface Factor {
  label: string;
  detail: string;
  points: number;
  icon: React.ReactNode;
}

function FactorRow({ label, detail, points, icon }: Factor) {
  const pos = points > 0;
  const neg = points < 0;
  return (
    <div className="flex items-center justify-between gap-3 py-1 border-b border-white/10 last:border-0">
      <div className="flex items-center gap-1.5 min-w-0">
        <span className="shrink-0">{icon}</span>
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-white leading-none">{label}</p>
          <p className="text-[9px] text-white/60 mt-0.5 leading-none">{detail}</p>
        </div>
      </div>
      <span className={`shrink-0 text-[11px] font-bold font-mono px-1.5 py-0.5 rounded ${
        pos  ? "bg-emerald-500/30 text-emerald-300"
        : neg ? "bg-rose-500/30 text-rose-300"
        :       "bg-white/10 text-white/50"
      }`}>
        {pos ? "+" : ""}{points}
      </span>
    </div>
  );
}

function ScoreBreakdown({ entry }: { entry: VWAPEntry & { isPullback?: boolean } }) {
  const nearVwap = Math.abs(entry.distancePct) < 1.5;
  const isPullback = !!(entry as any).isPullback;
  const isMtfFull = entry.mtfAlignment === "FULL";

  const factors: Factor[] = [
    {
      label: "Daily VWAP Position",
      detail: entry.aboveVwap
        ? `Price ₹${entry.currentPrice} is ${entry.distancePct.toFixed(2)}% above VWAP ₹${entry.vwap}`
        : `Price ₹${entry.currentPrice} is ${Math.abs(entry.distancePct).toFixed(2)}% below VWAP ₹${entry.vwap}`,
      points: entry.aboveVwap ? 2 : -2,
      icon: entry.aboveVwap
        ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
        : <XCircle className="h-3.5 w-3.5 text-rose-400" />,
    },
    {
      label: "VWAP Slope",
      detail: entry.slope === "rising"
        ? "VWAP trending up over 5 sessions — bullish momentum"
        : entry.slope === "falling"
        ? "VWAP trending down over 5 sessions — bearish pressure"
        : "VWAP flat over 5 sessions — no clear direction",
      points: entry.slope === "rising" ? 1 : entry.slope === "falling" ? -1 : 0,
      icon: entry.slope === "rising"
        ? <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
        : entry.slope === "falling"
        ? <TrendingDown className="h-3.5 w-3.5 text-rose-400" />
        : <Minus className="h-3.5 w-3.5 text-slate-400" />,
    },
    {
      label: "Order Flow Bias",
      detail: `${entry.buyPressurePct.toFixed(0)}% estimated buying volume — ${
        entry.orderFlowBias === "BUYING" ? "net accumulation"
        : entry.orderFlowBias === "SELLING" ? "net distribution"
        : "balanced supply/demand"
      }`,
      points: entry.orderFlowBias === "BUYING" ? 1 : entry.orderFlowBias === "SELLING" ? -1 : 0,
      icon: entry.orderFlowBias === "BUYING"
        ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
        : entry.orderFlowBias === "SELLING"
        ? <XCircle className="h-3.5 w-3.5 text-rose-400" />
        : <MinusCircle className="h-3.5 w-3.5 text-slate-400" />,
    },
    {
      label: "VWAP Proximity",
      detail: nearVwap
        ? `Only ${Math.abs(entry.distancePct).toFixed(2)}% from VWAP — ideal pullback zone`
        : `${Math.abs(entry.distancePct).toFixed(2)}% from VWAP — extended from key level`,
      points: nearVwap ? 1 : 0,
      icon: nearVwap
        ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
        : <MinusCircle className="h-3.5 w-3.5 text-slate-400" />,
    },
    {
      label: "Pullback Setup",
      detail: isPullback
        ? `Classic VWAP support retest (0–2.5% above) with rising slope & buying flow`
        : `No pullback pattern — price not in retest zone`,
      points: isPullback ? 1 : 0,
      icon: isPullback
        ? <CheckCircle2 className="h-3.5 w-3.5 text-amber-400" />
        : <MinusCircle className="h-3.5 w-3.5 text-slate-400" />,
    },
    {
      label: "MTF Alignment Bonus",
      detail: isMtfFull
        ? `Above Daily + Weekly + Monthly VWAP — strongest confluence`
        : `${entry.mtfScore}/3 timeframes aligned — partial confluence only`,
      points: isMtfFull ? 1 : 0,
      icon: isMtfFull
        ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" />
        : <MinusCircle className="h-3.5 w-3.5 text-slate-400" />,
    },
  ];

  const total = factors.reduce((s, f) => s + f.points, 0);
  const barPct = Math.max(0, Math.min(100, ((total + 4) / 9) * 100));
  const barColor = total >= 3 ? "bg-emerald-400" : total >= 1 ? "bg-emerald-600" : total >= -1 ? "bg-blue-500" : total >= -3 ? "bg-amber-500" : "bg-rose-500";

  return (
    <div className="w-64 space-y-0">
      <div className="flex items-center gap-1.5 pb-2 mb-1 border-b border-white/15">
        <Info className="h-3 w-3 text-white/60" />
        <span className="text-[10px] font-semibold text-white/80 uppercase tracking-wide">Entry Confluence</span>
        <span className="ml-auto text-[10px] font-mono font-bold text-white">
          {total > 0 ? "+" : ""}{total} / max 6
        </span>
      </div>
      {factors.map(f => <FactorRow key={f.label} {...f} />)}
      <div className="pt-2 mt-1 border-t border-white/15 space-y-1.5">
        <div className="flex items-center justify-between text-[10px]">
          <span className="text-white/60">Overall score</span>
          <span className={`font-bold font-mono ${
            total >= 3 ? "text-emerald-300"
            : total >= 0 ? "text-blue-300"
            : "text-rose-300"
          }`}>{total > 0 ? "+" : ""}{total}</span>
        </div>
        <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
          <div className={`h-full rounded-full ${barColor}`} style={{ width: `${barPct}%` }} />
        </div>
        <p className="text-[9px] text-white/40 leading-tight">
          Hover each factor for detail. Score drives table sort order.
        </p>
      </div>
    </div>
  );
}

function ScoreCell({ entry }: { entry: VWAPEntry }) {
  const score = entry.score;
  const pct = Math.max(0, Math.min(100, ((score + 4) / 9) * 100));
  const color = score >= 3 ? "bg-emerald-400" : score >= 1 ? "bg-emerald-600" : score >= -1 ? "bg-blue-500" : score >= -3 ? "bg-amber-500" : "bg-rose-500";

  return (
    <Tooltip delayDuration={200}>
      <TooltipTrigger asChild>
        <div className="flex items-center gap-1.5 cursor-help group">
          <div className="w-16 h-1.5 bg-muted rounded-full overflow-hidden group-hover:ring-1 group-hover:ring-primary/30 transition-all">
            <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
          </div>
          <span className="text-[10px] font-mono text-muted-foreground">
            {score > 0 ? "+" : ""}{score}
          </span>
          <Info className="h-2.5 w-2.5 text-muted-foreground/40 group-hover:text-primary/60 transition-colors" />
        </div>
      </TooltipTrigger>
      <TooltipContent
        side="left"
        className="bg-popover border border-border text-foreground p-3 shadow-2xl max-w-none"
      >
        <ScoreBreakdown entry={entry} />
      </TooltipContent>
    </Tooltip>
  );
}

function MTFDots({ entry }: { entry: VWAPEntry }) {
  const frames = [
    { label: "D", above: entry.aboveVwap,        title: `Daily VWAP ₹${entry.vwap}` },
    { label: "W", above: entry.aboveWeeklyVwap,  title: entry.weeklyVwap  ? `Weekly VWAP ₹${entry.weeklyVwap}`  : "Weekly VWAP unavailable" },
    { label: "M", above: entry.aboveMonthlyVwap, title: entry.monthlyVwap ? `Monthly VWAP ₹${entry.monthlyVwap}` : "Monthly VWAP unavailable" },
  ];
  const alignColor = entry.mtfAlignment === "FULL" ? "text-emerald-300 border-emerald-500/40 bg-emerald-950/40"
    : entry.mtfAlignment === "PARTIAL" ? "text-amber-400 border-amber-500/30 bg-amber-950/30"
    : "text-rose-400 border-rose-500/30 bg-rose-950/20";

  return (
    <div className="flex items-center gap-0.5" title={`MTF Alignment: ${entry.mtfAlignment} (${entry.mtfScore}/3)`}>
      {frames.map(({ label, above, title }) => (
        <span
          key={label}
          title={title}
          className={`inline-flex items-center justify-center text-[9px] font-bold w-5 h-5 rounded border ${
            above === true  ? "bg-emerald-950/60 text-emerald-400 border-emerald-500/40"
            : above === false ? "bg-rose-950/50 text-rose-400 border-rose-500/30"
            : "bg-muted/50 text-muted-foreground border-border"
          }`}
        >
          {label}
        </span>
      ))}
      <span className={`ml-1 text-[9px] font-bold px-1 py-0.5 rounded border ${alignColor}`}>
        {entry.mtfScore}/3
      </span>
    </div>
  );
}

type SortKey = "score" | "distancePct" | "buyPressurePct" | "symbol" | "sector";

// ─── Main Component ───────────────────────────────────────────────────────────

export default function Screener() {
  const { data: presets } = useListScreenerPresets({
    query: { refetchInterval: 60_000, staleTime: 30_000 },
  });
  const runScreenerMutation = useRunScreener();

  const [criteria, setCriteria] = useState<ScreenerCriteria>({ exchange: "ALL" });
  const [vwapFilters, setVwapFilters] = useState({ aboveVwap: false, risingSlope: false, buyingFlow: false });
  const [regimeFilter, setRegimeFilter] = useState(false);
  const { data: regime } = useRegime();

  // Chart panel state
  const [chartSymbol, setChartSymbol] = useState<string | null>(null);
  const [chartName, setChartName]     = useState<string>("");
  const [orderOpen, setOrderOpen]     = useState(false);
  const [orderSymbol, setOrderSymbol] = useState("");
  const [orderPrice, setOrderPrice]   = useState<number | undefined>();

  const openChart = useCallback((sym: string, name: string, price?: number) => {
    setChartSymbol(sym);
    setChartName(name);
    setOrderPrice(price);
  }, []);

  const openOrder = useCallback((sym: string, price?: number) => {
    setOrderSymbol(sym);
    setOrderPrice(price);
    setOrderOpen(true);
  }, []);

  // VWAP scan query
  const { data: vwapScan, isLoading: vwapLoading, refetch: refetchVwap, dataUpdatedAt } = useQuery<{ results: VWAPEntry[]; scannedAt: string }>({
    queryKey: ["vwap-scan"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/screener/vwap-scan`);
      if (!r.ok) throw new Error("Failed to fetch VWAP scan");
      return r.json();
    },
    staleTime: 60_000,
    retry: 1,
    refetchInterval: 30_000,
  });

  // VWAP scan local sorting/filtering
  const [sortKey, setSortKey] = useState<SortKey>("score");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [sectorFilter, setSectorFilter] = useState("ALL");
  const [signalFilter, setSignalFilter] = useState("ALL");
  const [showPullbackOnly, setShowPullbackOnly] = useState(false);
  const [showMTFOnly, setShowMTFOnly] = useState(false);

  const sectors = useMemo(() => {
    const s = new Set((vwapScan?.results ?? []).map(r => r.sector));
    return ["ALL", ...Array.from(s).sort()];
  }, [vwapScan]);

  const pullbackCount = useMemo(
    () => (vwapScan?.results ?? []).filter(r => (r as any).isPullback).length,
    [vwapScan]
  );

  const mtfFullCount = useMemo(
    () => (vwapScan?.results ?? []).filter(r => (r as any).mtfAlignment === "FULL").length,
    [vwapScan]
  );

  const sortedVwap = useMemo(() => {
    let data = vwapScan?.results ?? [];
    if (sectorFilter !== "ALL") data = data.filter(r => r.sector === sectorFilter);
    if (signalFilter !== "ALL") data = data.filter(r => r.vwapSignal === signalFilter);
    if (showPullbackOnly) data = data.filter(r => (r as any).isPullback);
    if (showMTFOnly) data = data.filter(r => r.mtfAlignment === "FULL");
    if (regimeFilter && regime?.ok) {
      const r = regime.regime;
      if (r === "BULL")     data = data.filter(e => e.score >= 3 && e.vwapSignal === "BULLISH");
      if (r === "CAUTION")  data = data.filter(e => e.score >= 4 && e.vwapSignal === "BULLISH");
      if (r === "BEAR")     data = data.filter(e => e.vwapSignal === "BEARISH");
      if (r === "RECOVERY") data = data.filter(e => e.score >= 4 && e.vwapSignal === "BULLISH");
    }
    return [...data].sort((a, b) => {
      const av = a[sortKey as keyof VWAPEntry] as number | string;
      const bv = b[sortKey as keyof VWAPEntry] as number | string;
      const cmp = typeof av === "string" ? av.localeCompare(bv as string) : (av as number) - (bv as number);
      return sortDir === "desc" ? -cmp : cmp;
    });
  }, [vwapScan, sortKey, sortDir, sectorFilter, signalFilter, showPullbackOnly, showMTFOnly, regimeFilter, regime]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir(d => d === "desc" ? "asc" : "desc");
    else { setSortKey(key); setSortDir("desc"); }
  }

  function SortHeader({ k, label }: { k: SortKey; label: string }) {
    const active = sortKey === k;
    return (
      <TableHead className="cursor-pointer select-none" onClick={() => toggleSort(k)}>
        <span className="flex items-center gap-1">
          {label}
          {active
            ? (sortDir === "desc" ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />)
            : <ArrowUpDown className="h-3 w-3 opacity-40" />}
        </span>
      </TableHead>
    );
  }

  // VWAP data map for enriching screener results
  const vwapMap = useMemo(() => {
    const m = new Map<string, VWAPEntry>();
    (vwapScan?.results ?? []).forEach(r => m.set(r.symbol, r));
    return m;
  }, [vwapScan]);

  // Apply VWAP post-filters to screener results
  const screenerResults = useMemo(() => {
    let results = runScreenerMutation.data?.results ?? [];
    if (vwapFilters.aboveVwap || vwapFilters.risingSlope || vwapFilters.buyingFlow) {
      results = results.filter(stock => {
        const v = vwapMap.get(stock.symbol);
        if (!v) return !vwapFilters.aboveVwap && !vwapFilters.risingSlope && !vwapFilters.buyingFlow;
        if (vwapFilters.aboveVwap && !v.aboveVwap) return false;
        if (vwapFilters.risingSlope && v.slope !== "rising") return false;
        if (vwapFilters.buyingFlow && v.orderFlowBias !== "BUYING") return false;
        return true;
      });
    }
    return results;
  }, [runScreenerMutation.data, vwapMap, vwapFilters]);

  const handleRun = () => {
    runScreenerMutation.mutate({ data: criteria }, {
      onSuccess: () => toast.success("Screener run successfully"),
      onError: () => toast.error("Failed to run screener"),
    });
  };

  const loadPreset = (preset: any) => {
    setCriteria(preset.criteria);
    runScreenerMutation.mutate({ data: preset.criteria });
  };

  const anyVwapFilter = vwapFilters.aboveVwap || vwapFilters.risingSlope || vwapFilters.buyingFlow;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Screener</h1>
          <p className="text-muted-foreground">Find stocks matching your technical & volume-flow criteria</p>
        </div>
        <div className="flex items-center gap-2 overflow-x-auto pb-2 md:pb-0">
          {presets?.presets.map(preset => (
            <Button key={preset.id} variant="outline" size="sm" onClick={() => loadPreset(preset)}>
              {preset.name}
            </Button>
          ))}
        </div>
      </div>

      {/* Market Regime Banner */}
      <MarketRegimeBanner
        showFilter
        filterEnabled={regimeFilter}
        onFilterChange={setRegimeFilter}
      />

      <Tabs defaultValue="screener">
        <TabsList>
          <TabsTrigger value="screener" className="gap-1.5"><Filter className="h-3.5 w-3.5" />Custom Screener</TabsTrigger>
          <TabsTrigger value="vwap-scan" className="gap-1.5">
            <Activity className="h-3.5 w-3.5" />VWAP Scan
            {vwapScan && <span className="ml-1 bg-primary/20 text-primary text-[9px] px-1.5 py-0.5 rounded-full font-bold">{sortedVwap.length}</span>}
          </TabsTrigger>
          <TabsTrigger value="rr-map" className="gap-1.5">
            <Target className="h-3.5 w-3.5" />R:R Map
          </TabsTrigger>
        </TabsList>

        {/* ── Custom Screener ──────────────────────────────────────────── */}
        <TabsContent value="screener" className="mt-4">
          <div className="grid gap-6 md:grid-cols-4">
            <Card className="md:col-span-1">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base"><Filter className="h-4 w-4" />Filters</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label>Exchange</Label>
                  <Select value={criteria.exchange || "ALL"} onValueChange={(val: any) => setCriteria({ ...criteria, exchange: val })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All Exchanges</SelectItem>
                      <SelectItem value="NSE">NSE</SelectItem>
                      <SelectItem value="BSE">BSE</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label>RSI Range</Label>
                  <div className="flex items-center gap-2">
                    <Input type="number" placeholder="Min" value={criteria.rsiMin || ""}
                      onChange={e => setCriteria({ ...criteria, rsiMin: e.target.value ? Number(e.target.value) : null })} />
                    <span className="text-muted-foreground">–</span>
                    <Input type="number" placeholder="Max" value={criteria.rsiMax || ""}
                      onChange={e => setCriteria({ ...criteria, rsiMax: e.target.value ? Number(e.target.value) : null })} />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>Min Volume Factor</Label>
                  <Input type="number" placeholder="e.g. 1.5" step="0.1" value={criteria.minVolumeFactor || ""}
                    onChange={e => setCriteria({ ...criteria, minVolumeFactor: e.target.value ? Number(e.target.value) : null })} />
                </div>

                <div className="space-y-2">
                  <Label>Price vs EMA</Label>
                  <Select value={criteria.priceAboveEma || "none"} onValueChange={(val: any) => setCriteria({ ...criteria, priceAboveEma: val === "none" ? null : val })}>
                    <SelectTrigger><SelectValue placeholder="No Filter" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No Filter</SelectItem>
                      <SelectItem value="EMA20">Above EMA 20</SelectItem>
                      <SelectItem value="EMA50">Above EMA 50</SelectItem>
                      <SelectItem value="EMA200">Above EMA 200</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2 pt-1">
                  <div className="flex items-center space-x-2">
                    <Checkbox id="macd" checked={criteria.macdCrossover || false}
                      onCheckedChange={c => setCriteria({ ...criteria, macdCrossover: c ? true : null })} />
                    <Label htmlFor="macd">MACD Bullish Crossover</Label>
                  </div>
                  <div className="flex items-center space-x-2">
                    <Checkbox id="bb" checked={criteria.bbBreakout || false}
                      onCheckedChange={c => setCriteria({ ...criteria, bbBreakout: c ? true : null })} />
                    <Label htmlFor="bb">Bollinger Band Breakout</Label>
                  </div>
                </div>

                {/* Volume Flow section */}
                <div className="border-t pt-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-purple-400 mb-2">
                    <Activity className="h-3.5 w-3.5" /> Volume Flow
                    {vwapLoading && <Loader2 className="h-3 w-3 animate-spin ml-1 text-muted-foreground" />}
                  </div>
                  <div className="flex items-center space-x-2">
                    <Checkbox id="aboveVwap" checked={vwapFilters.aboveVwap}
                      onCheckedChange={c => setVwapFilters(f => ({ ...f, aboveVwap: !!c }))} />
                    <Label htmlFor="aboveVwap">Price above VWAP</Label>
                  </div>
                  <div className="flex items-center space-x-2">
                    <Checkbox id="risingSlope" checked={vwapFilters.risingSlope}
                      onCheckedChange={c => setVwapFilters(f => ({ ...f, risingSlope: !!c }))} />
                    <Label htmlFor="risingSlope">VWAP slope rising</Label>
                  </div>
                  <div className="flex items-center space-x-2">
                    <Checkbox id="buyingFlow" checked={vwapFilters.buyingFlow}
                      onCheckedChange={c => setVwapFilters(f => ({ ...f, buyingFlow: !!c }))} />
                    <Label htmlFor="buyingFlow">Buying order flow</Label>
                  </div>
                  {anyVwapFilter && !vwapScan && (
                    <p className="text-[10px] text-muted-foreground">Loading VWAP data — results will update automatically.</p>
                  )}
                </div>
              </CardContent>
              <CardFooter>
                <Button className="w-full" onClick={handleRun} disabled={runScreenerMutation.isPending}>
                  {runScreenerMutation.isPending
                    ? <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    : <Play className="h-4 w-4 mr-2" />}
                  Run Screener
                </Button>
              </CardFooter>
            </Card>

            <Card className="md:col-span-3">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle>Results</CardTitle>
                    <CardDescription>
                      {runScreenerMutation.data
                        ? `${screenerResults.length} stock${screenerResults.length !== 1 ? "s" : ""} matched${anyVwapFilter ? " (VWAP filtered)" : ""}`
                        : "Run the screener to see results"}
                    </CardDescription>
                  </div>
                  {anyVwapFilter && runScreenerMutation.data && (
                    <Badge variant="secondary" className="text-purple-400 border-purple-500/30 bg-purple-950/30 gap-1">
                      <Activity className="h-3 w-3" /> Volume Flow Active
                    </Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                {runScreenerMutation.isPending ? (
                  <div className="h-64 flex items-center justify-center">
                    <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                  </div>
                ) : screenerResults.length > 0 ? (
                  <div className="rounded-md border overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Symbol</TableHead>
                          <TableHead>Price</TableHead>
                          <TableHead>Change</TableHead>
                          <TableHead>RSI</TableHead>
                          <TableHead>Vol Ratio</TableHead>
                          <TableHead>VWAP</TableHead>
                          <TableHead>Slope</TableHead>
                          <TableHead>Flow</TableHead>
                          <TableHead>Signal</TableHead>
                        <TableHead></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {screenerResults.map(stock => {
                          const v = vwapMap.get(stock.symbol);
                          return (
                            <TableRow key={stock.id}>
                              <TableCell>
                                <Link href={`/stocks/${stock.symbol}`} className="font-medium hover:underline hover:text-primary">
                                  <div>{stock.symbol}</div>
                                  <div className="text-[10px] text-muted-foreground">{stock.sector}</div>
                                </Link>
                              </TableCell>
                              <TableCell className="font-mono text-sm">₹{stock.currentPrice.toFixed(2)}</TableCell>
                              <TableCell><PriceChange change={stock.change} changePct={stock.changePct} /></TableCell>
                              <TableCell><RsiBadge value={stock.indicators.rsi14} /></TableCell>
                              <TableCell className="font-mono text-sm">
                                {stock.indicators.volumeRatio ? `${stock.indicators.volumeRatio.toFixed(1)}x` : "—"}
                              </TableCell>
                              <TableCell>
                                {v ? (
                                  <div>
                                    <div className={`text-xs font-mono ${v.aboveVwap ? "text-emerald-400" : "text-rose-400"}`}>
                                      {v.aboveVwap ? "▲" : "▼"} {Math.abs(v.distancePct).toFixed(1)}%
                                    </div>
                                    <div className="text-[10px] text-muted-foreground">₹{v.vwap.toFixed(0)}</div>
                                  </div>
                                ) : <span className="text-muted-foreground text-xs">—</span>}
                              </TableCell>
                              <TableCell>
                                {v ? <SlopeIcon slope={v.slope} /> : <span className="text-muted-foreground text-xs">—</span>}
                              </TableCell>
                              <TableCell>
                                {v ? <BiasChip bias={v.orderFlowBias} /> : <span className="text-muted-foreground text-xs">—</span>}
                              </TableCell>
                              <TableCell>
                                {stock.signalType
                                  ? <span className={stock.signalType === "BULLISH" ? "text-green-500 text-xs font-bold" : "text-red-500 text-xs font-bold"}>{stock.signalType}</span>
                                  : "—"}
                              </TableCell>
                              <TableCell onClick={e => e.stopPropagation()}>
                                <div className="flex items-center gap-1 justify-end">
                                  <WatchButton symbol={stock.symbol} />
                                  <AlertButton symbol={stock.symbol} currentPrice={stock.currentPrice} />
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                ) : (
                  <div className="h-64 flex flex-col items-center justify-center text-muted-foreground bg-muted/20 rounded-md border border-dashed">
                    <Filter className="h-8 w-8 mb-2 opacity-30" />
                    {runScreenerMutation.data ? "No stocks match the current criteria." : "Define criteria and click Run to see opportunities."}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* ── VWAP Scan Tab ─────────────────────────────────────────────── */}
        <TabsContent value="vwap-scan" className="mt-4">
          <TooltipProvider>
            <div className="space-y-4">
            {/* Summary stats */}
            {vwapScan && (() => {
              const bullish = vwapScan.results.filter(r => r.vwapSignal === "BULLISH").length;
              const bearish = vwapScan.results.filter(r => r.vwapSignal === "BEARISH").length;
              const aboveVwap = vwapScan.results.filter(r => r.aboveVwap).length;
              const buying = vwapScan.results.filter(r => r.orderFlowBias === "BUYING").length;
              const total = vwapScan.results.length;
              return (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {[
                    { label: "Above VWAP", value: `${aboveVwap}/${total}`, sub: `${((aboveVwap/total)*100).toFixed(0)}% of stocks`, color: "text-emerald-400" },
                    { label: "VWAP Bullish", value: bullish, sub: `price above +1σ band`, color: "text-emerald-400" },
                    { label: "VWAP Bearish", value: bearish, sub: `price below −1σ band`, color: "text-rose-400" },
                    { label: "Buying Flow", value: `${buying}/${total}`, sub: `net buying pressure`, color: "text-blue-400" },
                    { label: "Pullback Alerts", value: vwapScan.results.filter(r => (r as any).isPullback).length, sub: `0–2.5% above VWAP support`, color: "text-amber-400" },
                    { label: "MTF Aligned", value: vwapScan.results.filter(r => (r as any).mtfAlignment === "FULL").length, sub: `above Daily+Weekly+Monthly VWAP`, color: "text-emerald-300" },
                  ].map(card => (
                    <Card key={card.label} className="py-3 px-4">
                      <div className="text-xs text-muted-foreground">{card.label}</div>
                      <div className={`text-2xl font-bold font-mono mt-0.5 ${card.color}`}>{card.value}</div>
                      <div className="text-[10px] text-muted-foreground mt-0.5">{card.sub}</div>
                    </Card>
                  ))}
                </div>
              );
            })()}

            <Card>
              <CardHeader className="pb-3 border-b">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Activity className="h-4 w-4 text-purple-400" />
                    <span className="font-semibold">VWAP Scan — All Stocks</span>
                    {vwapScan && (
                      <span className="text-xs text-muted-foreground">
                        updated {new Date(vwapScan.scannedAt).toLocaleTimeString()}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Button
                      variant={showPullbackOnly ? "default" : "outline"}
                      size="sm"
                      className={`h-7 px-2.5 text-xs gap-1.5 ${showPullbackOnly ? "bg-amber-500/20 text-amber-400 border-amber-500/50 hover:bg-amber-500/30" : ""}`}
                      onClick={() => setShowPullbackOnly(p => !p)}
                    >
                      <TrendingUp className="h-3 w-3" />
                      Pullback Alerts
                      {pullbackCount > 0 && (
                        <span className={`rounded-full text-[9px] px-1.5 py-0.5 font-bold ${showPullbackOnly ? "bg-amber-500/30" : "bg-muted"}`}>
                          {pullbackCount}
                        </span>
                      )}
                    </Button>
                    <Button
                      variant={showMTFOnly ? "default" : "outline"}
                      size="sm"
                      className={`h-7 px-2.5 text-xs gap-1.5 ${showMTFOnly ? "bg-emerald-500/20 text-emerald-400 border-emerald-500/50 hover:bg-emerald-500/30" : ""}`}
                      onClick={() => setShowMTFOnly(p => !p)}
                      title="Show only stocks where price is above Daily, Weekly & Monthly VWAP simultaneously"
                    >
                      <Activity className="h-3 w-3" />
                      MTF Aligned
                      {mtfFullCount > 0 && (
                        <span className={`rounded-full text-[9px] px-1.5 py-0.5 font-bold ${showMTFOnly ? "bg-emerald-500/30" : "bg-muted"}`}>
                          {mtfFullCount}
                        </span>
                      )}
                    </Button>
                    <Select value={sectorFilter} onValueChange={setSectorFilter}>
                      <SelectTrigger className="w-36 h-7 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {sectors.map(s => <SelectItem key={s} value={s} className="text-xs">{s}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <Select value={signalFilter} onValueChange={setSignalFilter}>
                      <SelectTrigger className="w-32 h-7 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL" className="text-xs">All Signals</SelectItem>
                        <SelectItem value="BULLISH" className="text-xs">Bullish</SelectItem>
                        <SelectItem value="NEUTRAL" className="text-xs">Neutral</SelectItem>
                        <SelectItem value="BEARISH" className="text-xs">Bearish</SelectItem>
                      </SelectContent>
                    </Select>
                    <Button
                      variant={regimeFilter ? "default" : "outline"}
                      size="sm"
                      className={`h-7 px-2.5 text-xs gap-1.5 ${regimeFilter
                        ? regime?.regime === "BULL"     ? "bg-emerald-500/20 text-emerald-400 border-emerald-500/50 hover:bg-emerald-500/30"
                          : regime?.regime === "BEAR"   ? "bg-rose-500/20 text-rose-400 border-rose-500/50 hover:bg-rose-500/30"
                          : regime?.regime === "CAUTION"? "bg-amber-500/20 text-amber-400 border-amber-500/50 hover:bg-amber-500/30"
                          :                              "bg-blue-500/20 text-blue-400 border-blue-500/50 hover:bg-blue-500/30"
                        : ""}`}
                      onClick={() => setRegimeFilter(p => !p)}
                      title="Show only stocks appropriate for the current market regime (based on Nifty 50 EMA50/200)"
                    >
                      <ShieldCheck className="h-3 w-3" />
                      {regimeFilter ? `${regime?.regime ?? "?"} Regime ON` : "Regime Filter"}
                    </Button>
                    <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => refetchVwap()}>
                      <RefreshCw className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                {vwapLoading ? (
                  <div className="p-6 space-y-3">
                    <div className="flex items-center gap-2 text-sm text-muted-foreground mb-4">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Fetching VWAP data for all stocks — this takes ~30 seconds on first load…
                    </div>
                    {[...Array(8)].map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
                  </div>
                ) : !vwapScan?.results.length ? (
                  <div className="h-40 flex items-center justify-center text-muted-foreground text-sm">
                    No data available. Try refreshing.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <SortHeader k="symbol" label="Symbol" />
                          <TableHead>Price</TableHead>
                          <SortHeader k="distancePct" label="vs VWAP" />
                          <TableHead>VWAP</TableHead>
                          <TableHead>Slope</TableHead>
                          <SortHeader k="buyPressurePct" label="Buy%" />
                          <TableHead>Flow</TableHead>
                          <TableHead>Signal</TableHead>
                          <SortHeader k="score" label="Score" />
                          <TableHead className="text-[10px]">MTF Align</TableHead>
                          <TableHead></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {sortedVwap.map(entry => (
                          <TableRow
                            key={entry.symbol}
                            className={`hover:bg-muted/30 cursor-pointer ${(entry as any).isPullback ? "border-l-2 border-l-amber-500/60" : ""} ${entry.mtfAlignment === "FULL" ? "border-r-2 border-r-emerald-500/40" : ""} ${chartSymbol === entry.symbol ? "bg-primary/5 border-l-2 border-l-primary" : ""}`}
                            onClick={() => openChart(entry.symbol, entry.name, entry.currentPrice)}
                          >
                            <TableCell>
                              <div className="flex items-center gap-1.5">
                                <span className="font-medium">{entry.symbol}</span>
                                {(entry as any).isPullback && (
                                  <span className="text-[9px] font-bold bg-amber-950/60 text-amber-400 border border-amber-500/30 px-1 py-0.5 rounded">
                                    PULLBACK
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-muted-foreground">{entry.sector}</div>
                            </TableCell>
                            <TableCell className="font-mono text-sm">₹{entry.currentPrice.toFixed(2)}</TableCell>
                            <TableCell>
                              <div className={`text-sm font-mono font-bold ${entry.aboveVwap ? "text-emerald-400" : "text-rose-400"}`}>
                                {entry.aboveVwap ? "▲" : "▼"} {Math.abs(entry.distancePct).toFixed(2)}%
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="text-xs font-mono text-muted-foreground">₹{entry.vwap.toFixed(2)}</div>
                              <div className="text-[10px] text-muted-foreground/60">
                                +1σ ₹{entry.vwapUpper1.toFixed(0)} / −1σ ₹{entry.vwapLower1.toFixed(0)}
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-1">
                                <SlopeIcon slope={entry.slope} />
                                <span className="text-xs capitalize">{entry.slope}</span>
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="text-sm font-mono">{entry.buyPressurePct.toFixed(0)}%</div>
                              <div className="w-12 h-1 bg-muted rounded-full mt-1 overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${entry.buyPressurePct > 50 ? "bg-emerald-500" : "bg-rose-500"}`}
                                  style={{ width: `${entry.buyPressurePct}%` }}
                                />
                              </div>
                            </TableCell>
                            <TableCell><BiasChip bias={entry.orderFlowBias} /></TableCell>
                            <TableCell><VwapSignalBadge signal={entry.vwapSignal} /></TableCell>
                            <TableCell><ScoreCell entry={entry} /></TableCell>
                            <TableCell onClick={e => e.stopPropagation()}>
                              <MTFDots entry={entry} />
                            </TableCell>
                            <TableCell onClick={e => e.stopPropagation()}>
                              <div className="flex flex-col gap-0.5">
                                <div className="flex items-center gap-0.5">
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-6 px-2 text-[10px] gap-1 text-muted-foreground hover:text-primary"
                                    onClick={() => openChart(entry.symbol, entry.name, entry.currentPrice)}
                                  >
                                    <BarChart2 className="h-3 w-3" />
                                    Chart
                                  </Button>
                                  <WatchButton symbol={entry.symbol} exchange={entry.exchange === "BSE" ? "BSE" : "NSE"} />
                                </div>
                                <AlertButton
                                  symbol={entry.symbol}
                                  currentPrice={entry.currentPrice}
                                  quickPrice={entry.vwap}
                                  quickLabel="VWAP"
                                />
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Legend */}
            <Card className="p-4">
              <div className="flex flex-wrap gap-x-8 gap-y-2 text-xs text-muted-foreground">
                <div><span className="font-semibold text-foreground">vs VWAP</span> — % distance of current price from cumulative VWAP (3-month anchor)</div>
                <div><span className="font-semibold text-foreground">Slope</span> — direction of VWAP over last 5 sessions</div>
                <div><span className="font-semibold text-foreground">Buy%</span> — estimated buying volume as % of total (Close position in H-L range)</div>
                <div><span className="font-semibold text-foreground">Signal</span> — BULLISH = above +1σ band · BEARISH = below −1σ band · NEUTRAL = within bands</div>
                <div><span className="font-semibold text-foreground">Score</span> — composite: Above VWAP (+2), Rising slope (+1), Buying flow (+1), Near VWAP (+1), Pullback (+1)</div>
                <div><span className="font-semibold text-amber-400">PULLBACK</span> — price 0–2.5% above VWAP with buying flow · classic support-retest long entry</div>
                <div><span className="font-semibold text-primary">Chart</span> — click any row or the Chart button to open the live chart panel (candlestick + EMA20/50/200 + VWAP + RSI + MACD)</div>
                <div>
                  <span className="font-semibold text-foreground">MTF Align</span> — three dots show whether price is above its <span className="text-foreground font-medium">D</span>aily / <span className="text-foreground font-medium">W</span>eekly / <span className="text-foreground font-medium">M</span>onthly anchored VWAP.{" "}
                  <span className="text-emerald-400">3/3 = FULL bull alignment</span> — the strongest confluence filter; use with Pullback Alerts for highest-quality entries. Score gets a +1 bonus for FULL alignment.
                </div>
              </div>
            </Card>
          </div>
          </TooltipProvider>
        </TabsContent>

        {/* ── R:R Heatmap Tab ──────────────────────────────────────────── */}
        <TabsContent value="rr-map" className="mt-4">
          <RrHeatmap />
        </TabsContent>
      </Tabs>

      {/* ── Live chart slide-over panel ───────────────────────────────── */}
      {chartSymbol && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 z-30 bg-black/40 backdrop-blur-[1px]"
            onClick={() => setChartSymbol(null)}
          />
          <ScreenerChartPanel
            symbol={chartSymbol}
            name={chartName}
            onClose={() => setChartSymbol(null)}
            onBuy={() => {
              setOrderSymbol(chartSymbol);
              setOrderOpen(true);
            }}
          />
        </>
      )}

      {/* Order dialog triggered from chart panel */}
      <OrderDialog
        open={orderOpen}
        onClose={() => setOrderOpen(false)}
        symbol={orderSymbol}
        currentPrice={orderPrice}
        defaultSide="BUY"
      />
    </div>
  );
}
