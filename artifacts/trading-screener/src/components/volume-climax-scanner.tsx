import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Link } from "wouter";
import {
  TrendingUp, TrendingDown, RefreshCw, ArrowRight,
  AlertTriangle, ChevronDown, ChevronUp, Flame, BarChart3,
} from "lucide-react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type ClimaxType = "CLIMAX_TOP" | "CLIMAX_BOTTOM" | "VOL_SURGE_UP" | "VOL_SURGE_DOWN";

interface ClimaxResult {
  symbol:        string;
  name:          string;
  sector:        string;
  exchange:      string;
  currentPrice:  number;
  open:          number;
  high:          number;
  low:           number;
  close:         number;
  changePct:     number;
  climaxType:    ClimaxType;
  volume:        number;
  avgVolume20:   number;
  volRatio:      number;
  barSpread:     number;
  avgSpread20:   number;
  spreadRatio:   number;
  closePosition: number;
  daysAgo:       number;
  w52High:       number;
  w52Low:        number;
  pctFrom52High: number;
  pctFrom52Low:  number;
  computedAt:    string;
}

interface ClimaxResponse {
  climaxes:   ClimaxResult[];
  total:      number;
  cached:     boolean;
  computedAt: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmtVol(v: number) {
  if (v >= 10_000_000) return `${(v / 10_000_000).toFixed(1)}Cr`;
  if (v >= 100_000)    return `${(v / 100_000).toFixed(1)}L`;
  if (v >= 1_000)      return `${(v / 1_000).toFixed(0)}K`;
  return `${v}`;
}

const TYPE_META: Record<ClimaxType, {
  label: string; icon: React.ReactNode; color: string; bg: string; border: string;
  interpretation: string; action: string;
}> = {
  CLIMAX_TOP: {
    label: "Climax Top",
    icon: <TrendingDown className="h-3 w-3" />,
    color: "text-rose-400", bg: "bg-rose-500/15", border: "border-rose-500/30",
    interpretation: "Huge volume + wide bar + bearish close near recent high",
    action: "Watch for reversal — selling exhaustion. Shorts may exit here.",
  },
  CLIMAX_BOTTOM: {
    label: "Climax Bottom",
    icon: <TrendingUp className="h-3 w-3" />,
    color: "text-emerald-400", bg: "bg-emerald-500/15", border: "border-emerald-500/30",
    interpretation: "Huge volume + wide bar + bullish close near recent low",
    action: "Watch for reversal — buying exhaustion. Longs may enter here.",
  },
  VOL_SURGE_UP: {
    label: "Volume Surge ↑",
    icon: <Flame className="h-3 w-3" />,
    color: "text-amber-400", bg: "bg-amber-500/15", border: "border-amber-500/30",
    interpretation: "Extreme volume on a wide up-bar — momentum acceleration",
    action: "Trend continuation likely. Watch next bar for follow-through.",
  },
  VOL_SURGE_DOWN: {
    label: "Volume Surge ↓",
    icon: <Flame className="h-3 w-3" />,
    color: "text-orange-400", bg: "bg-orange-500/15", border: "border-orange-500/30",
    interpretation: "Extreme volume on a wide down-bar — momentum dump",
    action: "Trend continuation down likely. Wait for stabilisation.",
  },
};

// ─── Mini OHLC bar SVG ────────────────────────────────────────────────────────

function OhlcMini({ open, high, low, close, w52High, w52Low }: {
  open: number; high: number; low: number; close: number;
  w52High: number; w52Low: number;
}) {
  const range = w52High - w52Low || 1;
  const toY = (p: number) => Math.round(((w52High - p) / range) * 52);

  const yHigh  = toY(high);
  const yLow   = toY(low);
  const yOpen  = toY(open);
  const yClose = toY(close);
  const isBull = close >= open;
  const bodyTop    = Math.min(yOpen, yClose);
  const bodyBottom = Math.max(yOpen, yClose);
  const bodyH      = Math.max(bodyBottom - bodyTop, 2);
  const barColor   = isBull ? "#34d399" : "#f87171";

  return (
    <svg width={28} height={56} className="shrink-0">
      {/* 52w range background */}
      <rect x={11} y={0} width={6} height={56} fill="#ffffff06" rx={1} />
      {/* Wick */}
      <line x1={14} y1={yHigh} x2={14} y2={yLow} stroke={barColor} strokeWidth={1.5} opacity={0.5} />
      {/* Body */}
      <rect x={8} y={bodyTop} width={12} height={bodyH} fill={barColor} rx={1} />
      {/* 52w high/low ticks */}
      <line x1={6} y1={0}  x2={22} y2={0}  stroke="#ffffff20" strokeWidth={1} />
      <line x1={6} y1={56} x2={22} y2={56} stroke="#ffffff20" strokeWidth={1} />
    </svg>
  );
}

// ─── Bar spread visualiser ────────────────────────────────────────────────────

function SpreadBar({ closePos, spreadRatio }: { closePos: number; spreadRatio: number }) {
  const barW = Math.min(spreadRatio * 33, 100);
  const dotX = closePos * barW;
  return (
    <div className="relative h-3 w-full rounded-full bg-muted/40 overflow-visible">
      <div
        className="absolute top-0 left-0 h-full rounded-full bg-primary/30"
        style={{ width: `${barW}%` }}
      />
      <div
        className="absolute top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full border-2 border-background shadow"
        style={{
          left: `${dotX}%`,
          backgroundColor: closePos >= 0.65 ? "#34d399" : closePos <= 0.35 ? "#f87171" : "#fbbf24",
        }}
      />
    </div>
  );
}

// ─── Card ─────────────────────────────────────────────────────────────────────

function ClimaxCard({ c }: { c: ClimaxResult }) {
  const meta = TYPE_META[c.climaxType];

  const pct52RangeUsed = c.w52High > c.w52Low
    ? ((c.close - c.w52Low) / (c.w52High - c.w52Low) * 100).toFixed(0)
    : "50";

  const volStrength = c.volRatio >= 6
    ? { label: "Extreme", color: "text-rose-400" }
    : c.volRatio >= 4
    ? { label: "Very High", color: "text-amber-400" }
    : { label: "High", color: "text-primary" };

  const daysAgoLabel = c.daysAgo === 0 ? "Today" : c.daysAgo === 1 ? "Yesterday" : `${c.daysAgo}d ago`;

  return (
    <Card className={`border ${meta.border} transition-shadow hover:shadow-lg hover:shadow-black/20`}>
      <CardContent className="p-4 space-y-3">
        {/* Header */}
        <div className="flex items-start gap-3">
          <OhlcMini
            open={c.open} high={c.high} low={c.low} close={c.close}
            w52High={c.w52High} w52Low={c.w52Low}
          />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <Link href={`/stocks/${c.symbol}`}
                className="text-base font-bold font-mono hover:text-primary transition-colors">
                {c.symbol}
              </Link>
              <span className={`flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded border ${meta.color} ${meta.bg} ${meta.border}`}>
                {meta.icon} {meta.label}
              </span>
              <span className="text-[10px] text-muted-foreground ml-auto">{daysAgoLabel}</span>
            </div>
            <p className="text-xs text-muted-foreground truncate mt-0.5">{c.name}</p>
            <div className="flex items-center gap-2 mt-1">
              <span className="font-mono font-bold text-sm">
                ₹{c.currentPrice.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
              <span className={`text-xs font-mono ${c.changePct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                {c.changePct >= 0 ? "+" : ""}{c.changePct.toFixed(2)}%
              </span>
            </div>
          </div>
        </div>

        {/* Volume callout */}
        <div className={`flex items-center justify-between rounded-md px-3 py-2 border ${meta.bg} ${meta.border}`}>
          <div className="flex items-center gap-2">
            <BarChart3 className={`h-4 w-4 ${meta.color}`} />
            <span className={`text-lg font-black font-mono ${meta.color}`}>{c.volRatio}×</span>
            <span className="text-xs text-muted-foreground">avg volume</span>
          </div>
          <div className="text-right text-xs">
            <p className="font-mono font-semibold">{fmtVol(c.volume)}</p>
            <p className="text-muted-foreground">vs {fmtVol(c.avgVolume20)} avg</p>
          </div>
        </div>

        {/* Detail panel */}
        <div className="rounded-md bg-muted/40 border border-border/60 px-3 py-2.5 space-y-2.5">
          {/* Interpretation */}
          <p className={`text-[10px] font-semibold ${meta.color}`}>{meta.interpretation}</p>

          {/* Close position within bar */}
          <div className="space-y-1">
            <div className="flex justify-between text-[10px] text-muted-foreground">
              <span>Close position within bar</span>
              <span className="font-mono">{(c.closePosition * 100).toFixed(0)}% of range</span>
            </div>
            <SpreadBar closePos={c.closePosition} spreadRatio={c.spreadRatio} />
            <div className="flex justify-between text-[10px] text-muted-foreground">
              <span>↓ Low ₹{c.low.toLocaleString("en-IN", { maximumFractionDigits: 0 })}</span>
              <span className="text-center">Bar: {c.spreadRatio}× wider than avg</span>
              <span>₹{c.high.toLocaleString("en-IN", { maximumFractionDigits: 0 })} High ↑</span>
            </div>
          </div>

          {/* 52-week context */}
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-muted-foreground">52w position</span>
            <div className="flex items-center gap-1.5">
              <span className="text-rose-400">L {c.w52Low.toLocaleString("en-IN", { maximumFractionDigits: 0 })}</span>
              <div className="w-20 h-1.5 bg-muted rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-rose-500 via-amber-400 to-emerald-500"
                  style={{ width: `${pct52RangeUsed}%` }}
                />
              </div>
              <span className="text-emerald-400">H {c.w52High.toLocaleString("en-IN", { maximumFractionDigits: 0 })}</span>
            </div>
          </div>
        </div>

        {/* Action hint + footer */}
        <div className="space-y-2">
          <p className="text-[10px] text-muted-foreground italic">{meta.action}</p>
          <div className="flex items-center justify-between pt-1 border-t border-border/50">
            <div className="flex items-center gap-2">
              <span className={`text-xs font-bold ${volStrength.color}`}>{volStrength.label} volume</span>
              <span className="text-muted-foreground/40">·</span>
              <Badge variant="outline" className="text-[10px] py-0">{c.sector}</Badge>
            </div>
            <Button variant="ghost" size="sm" asChild className="h-7 px-2 text-xs">
              <Link href={`/stocks/${c.symbol}`}>Chart <ArrowRight className="ml-1 h-3 w-3" /></Link>
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Scanner ──────────────────────────────────────────────────────────────────

type FilterTab = "ALL" | ClimaxType;

const TABS: { key: FilterTab; label: string }[] = [
  { key: "ALL",           label: "All" },
  { key: "CLIMAX_TOP",    label: "⬆ Climax Top" },
  { key: "CLIMAX_BOTTOM", label: "⬇ Climax Bottom" },
  { key: "VOL_SURGE_UP",  label: "🔥 Surge ↑" },
  { key: "VOL_SURGE_DOWN",label: "🔥 Surge ↓" },
];

const TAB_ACTIVE: Record<FilterTab, string> = {
  ALL:            "bg-primary/20    text-primary    border-primary/30",
  CLIMAX_TOP:     "bg-rose-500/20   text-rose-400   border-rose-500/30",
  CLIMAX_BOTTOM:  "bg-emerald-500/20 text-emerald-400 border-emerald-500/30",
  VOL_SURGE_UP:   "bg-amber-500/20  text-amber-400  border-amber-500/30",
  VOL_SURGE_DOWN: "bg-orange-500/20 text-orange-400 border-orange-500/30",
};

export function VolumeClimaxScanner() {
  const [tab, setTab]           = useState<FilterTab>("ALL");
  const [expanded, setExpanded] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  const { data, isLoading, isFetching } = useQuery<ClimaxResponse>({
    queryKey: ["volume-climax", refreshKey],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/signals/volume-climax${refreshKey > 0 ? "?refresh=true" : ""}`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    staleTime: 60_000,
    retry: 1,
    refetchInterval: 30_000,
  });

  const all    = data?.climaxes ?? [];
  const filtered = tab === "ALL" ? all : all.filter(c => c.climaxType === tab);
  const topCount  = all.filter(c => c.climaxType === "CLIMAX_TOP").length;
  const botCount  = all.filter(c => c.climaxType === "CLIMAX_BOTTOM").length;
  const surgeUpCt = all.filter(c => c.climaxType === "VOL_SURGE_UP").length;
  const surgeDnCt = all.filter(c => c.climaxType === "VOL_SURGE_DOWN").length;
  const total     = data?.total ?? 0;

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
        <div className="flex items-center gap-3 flex-wrap">
          <Flame className="h-5 w-5 text-orange-400 shrink-0" />
          <div className="text-left">
            <p className="font-semibold text-sm">Volume Climax Scanner</p>
            <p className="text-xs text-muted-foreground">
              ≥2.5× avg volume + wide spread bars · {total > 0 ? `${total} detected` : "scanning universe"}
            </p>
          </div>
          {total > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              {topCount  > 0 && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-500/15    text-rose-400    border border-rose-500/30">⬆ {topCount} top</span>}
              {botCount  > 0 && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">⬇ {botCount} bottom</span>}
              {surgeUpCt > 0 && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/15   text-amber-400   border border-amber-500/30">🔥 {surgeUpCt} surge↑</span>}
              {surgeDnCt > 0 && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-orange-500/15  text-orange-400  border border-orange-500/30">🔥 {surgeDnCt} surge↓</span>}
            </div>
          )}
        </div>
        <div className="flex items-center gap-3 shrink-0">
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
                  tab === t.key ? TAB_ACTIVE[t.key] : "text-muted-foreground hover:text-foreground border-transparent"
                }`}>
                {t.label}
              </button>
            ))}
            <span className="ml-auto text-[10px] text-muted-foreground italic">
              vol ≥2.5× avg · spread ≥1.4× avg · last 5 sessions
            </span>
          </div>

          {/* Content */}
          <div className="p-4">
            {isLoading ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-xs text-muted-foreground mb-3">
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  Scanning volume climaxes across {79} universe stocks…
                </div>
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <Card key={i}><CardContent className="p-4 space-y-3">
                      <Skeleton className="h-5 w-2/3" />
                      <Skeleton className="h-12 w-full" />
                      <Skeleton className="h-16 w-full" />
                    </CardContent></Card>
                  ))}
                </div>
              </div>
            ) : filtered.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-center">
                <AlertTriangle className="h-8 w-8 text-muted-foreground/40 mb-3" />
                <p className="text-sm font-medium text-muted-foreground">
                  {total === 0
                    ? "No volume climaxes in the last 5 sessions"
                    : "No results for this filter — try 'All'"}
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  Requires volume ≥2.5× 20-day avg + bar spread ≥1.4× average spread
                </p>
              </div>
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {filtered.map(c => <ClimaxCard key={c.symbol} c={c} />)}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
