import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Link } from "wouter";
import {
  TrendingUp, TrendingDown, RefreshCw, ArrowRight,
  AlertTriangle, ChevronDown, ChevronUp, Activity,
} from "lucide-react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type DivType = "BULL_DIV" | "BEAR_DIV" | "BULL_HIDDEN" | "BEAR_HIDDEN";

interface DivergenceResult {
  symbol:       string;
  name:         string;
  sector:       string;
  exchange:     string;
  currentPrice: number;
  changePct:    number;
  currentRSI:   number;
  divType:      DivType;
  priceP1:      number;
  priceP2:      number;
  rsiP1:        number;
  rsiP2:        number;
  p1BarsAgo:    number;
  p2BarsAgo:    number;
  rsiDiff:      number;
  computedAt:   string;
}

interface DivResponse {
  divergences: DivergenceResult[];
  total:       number;
  cached:      boolean;
  computedAt:  string;
}

// ─── Meta per type ────────────────────────────────────────────────────────────

const TYPE_META: Record<DivType, {
  label: string; short: string; icon: React.ReactNode;
  color: string; bg: string; border: string;
  dirLabel: string; explanation: string;
}> = {
  BULL_DIV: {
    label: "Bullish Divergence", short: "↑ Bull Div",
    icon: <TrendingUp className="h-3 w-3" />,
    color: "text-emerald-400", bg: "bg-emerald-500/15", border: "border-emerald-500/30",
    dirLabel: "Price LL · RSI HL",
    explanation: "Classic bullish reversal signal — momentum turning up before price",
  },
  BEAR_DIV: {
    label: "Bearish Divergence", short: "↓ Bear Div",
    icon: <TrendingDown className="h-3 w-3" />,
    color: "text-rose-400", bg: "bg-rose-500/15", border: "border-rose-500/30",
    dirLabel: "Price HH · RSI LH",
    explanation: "Classic bearish reversal signal — momentum fading at new highs",
  },
  BULL_HIDDEN: {
    label: "Bullish Hidden Div", short: "↑ Hidden",
    icon: <TrendingUp className="h-3 w-3" />,
    color: "text-teal-400", bg: "bg-teal-500/15", border: "border-teal-500/30",
    dirLabel: "Price HL · RSI LL",
    explanation: "Trend continuation signal — pullback on weakening RSI in uptrend",
  },
  BEAR_HIDDEN: {
    label: "Bearish Hidden Div", short: "↓ Hidden",
    icon: <TrendingDown className="h-3 w-3" />,
    color: "text-orange-400", bg: "bg-orange-500/15", border: "border-orange-500/30",
    dirLabel: "Price LH · RSI HH",
    explanation: "Trend continuation signal — bounce on rising RSI in downtrend",
  },
};

// ─── Mini RSI arc SVG ─────────────────────────────────────────────────────────

function RsiMiniChart({ p1, p2, type }: { p1: number; p2: number; type: DivType }) {
  const isBull = type === "BULL_DIV" || type === "BULL_HIDDEN";
  const w = 80, h = 28;
  // Normalise 0-100 into h
  const y1 = h - (p1 / 100) * h;
  const y2 = h - (p2 / 100) * h;
  const cx = w / 2, cy = (y1 + y2) / 2;
  const color = isBull ? "#34d399" : "#f87171";
  return (
    <svg width={w} height={h} className="shrink-0">
      {/* RSI midline */}
      <line x1={0} y1={h * 0.5} x2={w} y2={h * 0.5} stroke="#ffffff10" strokeWidth={1} strokeDasharray="2 2" />
      {/* Arc connecting P1 → P2 */}
      <path
        d={`M 8 ${y1} Q ${cx} ${cy - 8} ${w - 8} ${y2}`}
        fill="none" stroke={color} strokeWidth={1.5} strokeLinecap="round"
      />
      {/* Dots */}
      <circle cx={8}     cy={y1} r={3} fill={color} opacity={0.8} />
      <circle cx={w - 8} cy={y2} r={3} fill={color} />
      {/* Labels */}
      <text x={8}     y={y1 - 5} fontSize={8} fill={color} textAnchor="middle" opacity={0.9}>{p1.toFixed(0)}</text>
      <text x={w - 8} y={y2 - 5} fontSize={8} fill={color} textAnchor="middle">{p2.toFixed(0)}</text>
    </svg>
  );
}

// ─── Card ─────────────────────────────────────────────────────────────────────

function DivCard({ d }: { d: DivergenceResult }) {
  const meta = TYPE_META[d.divType];
  const isBull = d.divType === "BULL_DIV" || d.divType === "BULL_HIDDEN";

  const rsiStrength = d.rsiDiff >= 10
    ? { label: "Strong", color: "text-amber-400" }
    : d.rsiDiff >= 5
    ? { label: "Moderate", color: "text-primary" }
    : { label: "Mild", color: "text-muted-foreground" };

  const rsiBg =
    d.currentRSI >= 70 ? "text-rose-400"
    : d.currentRSI <= 30 ? "text-emerald-400"
    : "text-foreground";

  return (
    <Card className={`border ${meta.border} transition-shadow hover:shadow-lg hover:shadow-black/20`}>
      <CardContent className="p-4 space-y-3">
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <Link href={`/stocks/${d.symbol}`}
                className="text-base font-bold font-mono hover:text-primary transition-colors">
                {d.symbol}
              </Link>
              <span className={`flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded border ${meta.color} ${meta.bg} ${meta.border}`}>
                {meta.icon} {meta.label}
              </span>
            </div>
            <p className="text-xs text-muted-foreground truncate mt-0.5">{d.name}</p>
          </div>
          <div className="text-right shrink-0">
            <p className="font-mono font-bold text-sm">
              ₹{d.currentPrice.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </p>
            <p className={`text-xs font-mono ${d.changePct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
              {d.changePct >= 0 ? "+" : ""}{d.changePct.toFixed(2)}%
            </p>
          </div>
        </div>

        {/* Divergence detail panel */}
        <div className="rounded-md bg-muted/40 border border-border/60 px-3 py-2 space-y-2">
          {/* Direction label + RSI chart side by side */}
          <div className="flex items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className={`text-[10px] font-bold uppercase tracking-wide ${meta.color}`}>{meta.dirLabel}</p>
              <p className="text-[10px] text-muted-foreground leading-tight max-w-[140px]">{meta.explanation}</p>
            </div>
            <RsiMiniChart p1={d.rsiP1} p2={d.rsiP2} type={d.divType} />
          </div>

          {/* Pivot table */}
          <div className="grid grid-cols-3 gap-1 text-[10px] border-t border-border/40 pt-2">
            <div className="text-muted-foreground" />
            <div className="text-center text-muted-foreground font-medium">P1 ({d.p1BarsAgo}d ago)</div>
            <div className="text-center text-muted-foreground font-medium">P2 ({d.p2BarsAgo}d ago)</div>

            <div className="text-muted-foreground">Price</div>
            <div className="text-center font-mono">₹{d.priceP1.toLocaleString("en-IN", { maximumFractionDigits: 0 })}</div>
            <div className={`text-center font-mono font-bold ${isBull ? (d.priceP2 < d.priceP1 ? "text-rose-400" : "text-emerald-400") : (d.priceP2 > d.priceP1 ? "text-emerald-400" : "text-rose-400")}`}>
              ₹{d.priceP2.toLocaleString("en-IN", { maximumFractionDigits: 0 })}
            </div>

            <div className="text-muted-foreground">RSI 14</div>
            <div className="text-center font-mono">{d.rsiP1.toFixed(1)}</div>
            <div className={`text-center font-mono font-bold ${meta.color}`}>{d.rsiP2.toFixed(1)}</div>
          </div>
        </div>

        {/* Footer row */}
        <div className="flex items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5">
            <Activity className="h-3 w-3 text-muted-foreground" />
            <span className="text-muted-foreground">Current RSI:</span>
            <span className={`font-mono font-bold ${rsiBg}`}>{d.currentRSI.toFixed(1)}</span>
          </div>
          <span className="text-muted-foreground/40">·</span>
          <span className={`text-xs font-semibold ${rsiStrength.color}`}>{rsiStrength.label} divergence (Δ{d.rsiDiff})</span>
          <span className="text-muted-foreground/40">·</span>
          <Badge variant="outline" className="text-[10px] py-0">{d.sector}</Badge>
        </div>

        {/* CTA */}
        <div className="pt-1 border-t border-border/50 flex justify-end">
          <Button variant="ghost" size="sm" asChild className="h-7 px-2 text-xs">
            <Link href={`/stocks/${d.symbol}`}>Chart <ArrowRight className="ml-1 h-3 w-3" /></Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Scanner ──────────────────────────────────────────────────────────────────

type FilterTab = "ALL" | DivType;

const TABS: { key: FilterTab; label: string }[] = [
  { key: "ALL",         label: "All" },
  { key: "BULL_DIV",    label: "↑ Bullish" },
  { key: "BEAR_DIV",    label: "↓ Bearish" },
  { key: "BULL_HIDDEN", label: "↑ Hidden" },
  { key: "BEAR_HIDDEN", label: "↓ Hidden" },
];

const TAB_ACTIVE_CLASS: Record<FilterTab, string> = {
  ALL:         "bg-primary/20     text-primary     border-primary/30",
  BULL_DIV:    "bg-emerald-500/20 text-emerald-400 border-emerald-500/30",
  BEAR_DIV:    "bg-rose-500/20    text-rose-400    border-rose-500/30",
  BULL_HIDDEN: "bg-teal-500/20    text-teal-400    border-teal-500/30",
  BEAR_HIDDEN: "bg-orange-500/20  text-orange-400  border-orange-500/30",
};

export function RsiDivergenceScanner() {
  const [tab, setTab]         = useState<FilterTab>("ALL");
  const [expanded, setExpanded] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  const { data, isLoading, isFetching } = useQuery<DivResponse>({
    queryKey: ["rsi-divergence", refreshKey],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/signals/rsi-divergence${refreshKey > 0 ? "?refresh=true" : ""}`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    staleTime: 60_000,
    retry: 1,
    refetchInterval: 30_000,
  });

  const allDivs   = data?.divergences ?? [];
  const filtered  = tab === "ALL" ? allDivs : allDivs.filter(d => d.divType === tab);
  const bullCount = allDivs.filter(d => d.divType === "BULL_DIV").length;
  const bearCount = allDivs.filter(d => d.divType === "BEAR_DIV").length;
  const hBullCount = allDivs.filter(d => d.divType === "BULL_HIDDEN").length;
  const hBearCount = allDivs.filter(d => d.divType === "BEAR_HIDDEN").length;
  const total = data?.total ?? 0;

  const lastUpdated = data?.computedAt
    ? new Date(data.computedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
    : null;

  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden">
      {/* Header */}
      <div
        className="w-full flex items-center justify-between px-5 py-4 hover:bg-muted/30 transition-colors cursor-pointer select-none"
        onClick={() => setExpanded(v => !v)}
      >
        <div className="flex items-center gap-3">
          <Activity className="h-5 w-5 text-violet-400" />
          <div className="text-left">
            <p className="font-semibold text-sm">RSI Divergence Scanner</p>
            <p className="text-xs text-muted-foreground">
              Regular & hidden divergences on RSI-14 daily · {total > 0 ? `${total} detected` : "scanning universe"}
            </p>
          </div>
          {total > 0 && (
            <div className="flex items-center gap-1.5 ml-2 flex-wrap">
              {bullCount  > 0 && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">↑ {bullCount} bull</span>}
              {bearCount  > 0 && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-500/15    text-rose-400    border border-rose-500/30">↓ {bearCount} bear</span>}
              {hBullCount > 0 && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-teal-500/15    text-teal-400    border border-teal-500/30">↑ {hBullCount} hidden</span>}
              {hBearCount > 0 && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-orange-500/15  text-orange-400  border border-orange-500/30">↓ {hBearCount} hidden</span>}
            </div>
          )}
        </div>
        <div className="flex items-center gap-3">
          {lastUpdated && <span className="text-[10px] text-muted-foreground">updated {lastUpdated}</span>}
          <Button
            variant="ghost" size="sm" className="h-7 w-7 p-0"
            onClick={e => { e.stopPropagation(); setRefreshKey(k => k + 1); }}
            disabled={isFetching}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
          </Button>
          {expanded ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
        </div>
      </div>

      {expanded && (
        <div className="border-t border-border">
          {/* Filter tabs */}
          <div className="flex items-center gap-1 px-4 py-3 border-b border-border/50 bg-muted/20 flex-wrap">
            {TABS.map(t => (
              <button key={t.key}
                onClick={() => setTab(t.key)}
                className={`text-[11px] px-2.5 py-1 rounded font-medium transition-all border ${
                  tab === t.key
                    ? TAB_ACTIVE_CLASS[t.key]
                    : "text-muted-foreground hover:text-foreground border-transparent"
                }`}>
                {t.label}
              </button>
            ))}
            <span className="ml-auto text-[10px] text-muted-foreground italic">
              RSI-14 · 6mo daily · pivot lookback 3
            </span>
          </div>

          {/* Content */}
          <div className="p-4">
            {isLoading ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-xs text-muted-foreground mb-3">
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  Scanning RSI-14 divergences across {79} stocks — first load takes ~30s…
                </div>
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <Card key={i}><CardContent className="p-4 space-y-3">
                      <Skeleton className="h-5 w-2/3" />
                      <Skeleton className="h-20 w-full" />
                      <Skeleton className="h-4 w-1/2" />
                    </CardContent></Card>
                  ))}
                </div>
              </div>
            ) : filtered.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-center">
                <AlertTriangle className="h-8 w-8 text-muted-foreground/40 mb-3" />
                <p className="text-sm font-medium text-muted-foreground">
                  {total === 0
                    ? "No RSI divergences detected in the universe right now"
                    : "No results for this filter — try 'All'"}
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  Requires 2 confirmed pivots within the last 20 bars with RSI difference ≥ 2 pts
                </p>
              </div>
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {filtered.map(d => <DivCard key={`${d.symbol}-${d.divType}`} d={d} />)}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
