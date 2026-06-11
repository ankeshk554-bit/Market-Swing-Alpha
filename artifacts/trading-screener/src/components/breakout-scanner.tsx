import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Link } from "wouter";
import {
  TrendingUp, TrendingDown, Zap, RefreshCw,
  BarChart3, ArrowRight, AlertTriangle, ChevronDown, ChevronUp,
} from "lucide-react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type BreakoutType = "BULLISH_BREAKOUT" | "BEARISH_BREAKDOWN" | "NEAR_BREAKOUT";

interface BreakoutResult {
  symbol:        string;
  name:          string;
  sector:        string;
  exchange:      string;
  currentPrice:  number;
  breakoutType:  BreakoutType;
  level:         number;
  levelStrength: number;
  distancePct:   number;
  volRatio:      number;
  lastVolume:    number;
  changePct:     number;
  computedAt:    string;
}

interface BreakoutsResponse {
  breakouts:   BreakoutResult[];
  total:       number;
  cached:      boolean;
  computedAt:  string;
}

function fmtVol(v: number) {
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000)     return `${(v / 1_000).toFixed(0)}K`;
  return `${v}`;
}

const TYPE_META: Record<BreakoutType, { label: string; icon: React.ReactNode; color: string; bg: string; border: string }> = {
  BULLISH_BREAKOUT:  { label: "Bullish Breakout",  icon: <TrendingUp  className="h-3 w-3" />, color: "text-emerald-400", bg: "bg-emerald-500/15", border: "border-emerald-500/30" },
  BEARISH_BREAKDOWN: { label: "Bearish Breakdown", icon: <TrendingDown className="h-3 w-3" />, color: "text-rose-400",    bg: "bg-rose-500/15",    border: "border-rose-500/30"    },
  NEAR_BREAKOUT:     { label: "Near Breakout",     icon: <Zap          className="h-3 w-3" />, color: "text-amber-400",   bg: "bg-amber-500/15",   border: "border-amber-500/30"   },
};

function BreakoutCard({ b }: { b: BreakoutResult }) {
  const meta = TYPE_META[b.breakoutType];
  const isBull = b.breakoutType === "BULLISH_BREAKOUT";
  const isNear = b.breakoutType === "NEAR_BREAKOUT";

  return (
    <Card className={`border ${meta.border} transition-shadow hover:shadow-lg hover:shadow-black/20`}>
      <CardContent className="p-4 space-y-3">
        {/* Header row */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <Link href={`/stocks/${b.symbol}`}
                className="text-base font-bold font-mono hover:text-primary transition-colors">
                {b.symbol}
              </Link>
              <span className={`flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded border ${meta.color} ${meta.bg} ${meta.border}`}>
                {meta.icon} {meta.label}
              </span>
            </div>
            <p className="text-xs text-muted-foreground truncate mt-0.5">{b.name}</p>
          </div>
          <div className="text-right shrink-0">
            <p className="font-mono font-bold text-sm">₹{b.currentPrice.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
            <p className={`text-xs font-mono ${b.changePct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
              {b.changePct >= 0 ? "+" : ""}{b.changePct.toFixed(2)}%
            </p>
          </div>
        </div>

        {/* Level bar */}
        <div className="rounded-md bg-muted/40 border border-border/60 px-3 py-2 text-xs space-y-1.5">
          <div className="flex justify-between items-center">
            <span className="text-muted-foreground">{b.breakoutType === "BEARISH_BREAKDOWN" ? "Broke support" : "Broke resistance"}</span>
            <span className="font-mono font-semibold">₹{b.level.toFixed(2)}</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-muted-foreground">Distance from level</span>
            <span className={`font-mono font-semibold ${b.distancePct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
              {b.distancePct >= 0 ? "+" : ""}{b.distancePct.toFixed(2)}%
            </span>
          </div>
          {b.levelStrength > 1 && (
            <div className="flex justify-between items-center">
              <span className="text-muted-foreground">Level tested</span>
              <span className="font-mono font-semibold text-amber-400">{b.levelStrength}× — High conviction</span>
            </div>
          )}
        </div>

        {/* Volume row */}
        <div className="flex items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5">
            <BarChart3 className="h-3 w-3 text-muted-foreground" />
            <span className="text-muted-foreground">Vol ratio:</span>
            <span className={`font-mono font-bold ${b.volRatio >= 2 ? "text-amber-400" : b.volRatio >= 1.5 ? "text-emerald-400" : "text-foreground"}`}>
              {b.volRatio.toFixed(1)}×
            </span>
          </div>
          <span className="text-muted-foreground/40">·</span>
          <span className="text-muted-foreground">Vol: <span className="text-foreground font-mono">{fmtVol(b.lastVolume)}</span></span>
          <span className="text-muted-foreground/40">·</span>
          <Badge variant="outline" className="text-[10px] py-0">{b.sector}</Badge>
        </div>

        {/* CTA */}
        <div className="pt-1 border-t border-border/50 flex justify-between items-center">
          <div className="text-[10px] text-muted-foreground">
            {isNear
              ? `Price is ${Math.abs(b.distancePct).toFixed(2)}% below resistance`
              : isBull
              ? `Broke above R ₹${b.level.toFixed(0)} on ${b.volRatio.toFixed(1)}× volume`
              : `Broke below S ₹${b.level.toFixed(0)} on ${b.volRatio.toFixed(1)}× volume`}
          </div>
          <Button variant="ghost" size="sm" asChild className="h-7 px-2 text-xs">
            <Link href={`/stocks/${b.symbol}`}>Chart <ArrowRight className="ml-1 h-3 w-3" /></Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function BreakoutScanner() {
  const [typeFilter, setTypeFilter] = useState<"ALL" | BreakoutType>("ALL");
  const [expanded, setExpanded] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  const { data, isLoading, isFetching, dataUpdatedAt } = useQuery<BreakoutsResponse>({
    queryKey: ["breakouts", refreshKey],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/signals/breakouts${refreshKey > 0 ? "?refresh=true" : ""}`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    staleTime: 60_000,
    retry: 1,
    refetchInterval: 30_000,
  });

  const filtered = (data?.breakouts ?? []).filter(b =>
    typeFilter === "ALL" || b.breakoutType === typeFilter
  );

  const bullCount  = data?.breakouts.filter(b => b.breakoutType === "BULLISH_BREAKOUT").length  ?? 0;
  const bearCount  = data?.breakouts.filter(b => b.breakoutType === "BEARISH_BREAKDOWN").length ?? 0;
  const nearCount  = data?.breakouts.filter(b => b.breakoutType === "NEAR_BREAKOUT").length     ?? 0;
  const totalFound = data?.total ?? 0;

  const lastUpdated = data?.computedAt
    ? new Date(data.computedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
    : null;

  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden">
      {/* Section header */}
      <div
        className="w-full flex items-center justify-between px-5 py-4 hover:bg-muted/30 transition-colors cursor-pointer select-none"
        onClick={() => setExpanded(v => !v)}
      >
        <div className="flex items-center gap-3">
          <Zap className="h-5 w-5 text-amber-400" />
          <div className="text-left">
            <p className="font-semibold text-sm">Breakout Scanner</p>
            <p className="text-xs text-muted-foreground">
              Pivot-based S/R breakouts on above-average volume · {totalFound > 0 ? `${totalFound} detected` : "scanning all universe stocks"}
            </p>
          </div>
          {/* Stats pills */}
          {totalFound > 0 && (
            <div className="flex items-center gap-1.5 ml-2">
              {bullCount > 0 && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                  ↑ {bullCount} breakout{bullCount !== 1 ? "s" : ""}
                </span>
              )}
              {bearCount > 0 && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-400 border border-rose-500/30">
                  ↓ {bearCount} breakdown{bearCount !== 1 ? "s" : ""}
                </span>
              )}
              {nearCount > 0 && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30">
                  ⚡ {nearCount} near
                </span>
              )}
            </div>
          )}
        </div>
        <div className="flex items-center gap-3">
          {lastUpdated && (
            <span className="text-[10px] text-muted-foreground">updated {lastUpdated}</span>
          )}
          <Button
            variant="ghost" size="sm"
            className="h-7 w-7 p-0"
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
          <div className="flex items-center gap-1 px-4 py-3 border-b border-border/50 bg-muted/20">
            {(["ALL", "BULLISH_BREAKOUT", "BEARISH_BREAKDOWN", "NEAR_BREAKOUT"] as const).map(t => (
              <button key={t}
                onClick={() => setTypeFilter(t)}
                className={`text-[11px] px-2.5 py-1 rounded font-medium transition-all ${
                  typeFilter === t
                    ? t === "BULLISH_BREAKOUT"  ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                    : t === "BEARISH_BREAKDOWN" ? "bg-rose-500/20    text-rose-400    border border-rose-500/30"
                    : t === "NEAR_BREAKOUT"     ? "bg-amber-500/20   text-amber-400   border border-amber-500/30"
                    :                             "bg-primary/20     text-primary     border border-primary/30"
                    : "text-muted-foreground hover:text-foreground border border-transparent"
                }`}>
                {t === "ALL" ? "All" : t === "BULLISH_BREAKOUT" ? "↑ Bullish" : t === "BEARISH_BREAKDOWN" ? "↓ Bearish" : "⚡ Near"}
              </button>
            ))}
            <span className="ml-auto text-[10px] text-muted-foreground italic">
              {data?.cached ? "cached" : "live"} · vol filter: ≥1.2×avg
            </span>
          </div>

          {/* Content */}
          <div className="p-4">
            {isLoading ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-xs text-muted-foreground mb-3">
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  Scanning {79} universe stocks for breakouts — this may take up to 30s on first load…
                </div>
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <Card key={i}><CardContent className="p-4 space-y-3">
                      <Skeleton className="h-5 w-2/3" />
                      <Skeleton className="h-16 w-full" />
                      <Skeleton className="h-4 w-1/2" />
                    </CardContent></Card>
                  ))}
                </div>
              </div>
            ) : filtered.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-center">
                <AlertTriangle className="h-8 w-8 text-muted-foreground/40 mb-3" />
                <p className="text-sm font-medium text-muted-foreground">
                  {totalFound === 0
                    ? "No breakouts detected in the universe right now"
                    : `No ${typeFilter.replace(/_/g, " ").toLowerCase()} found`}
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  {totalFound === 0
                    ? "Market may be in consolidation — check back after the session opens"
                    : "Try switching to 'All' to see all detected breakouts"}
                </p>
              </div>
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {filtered.map(b => <BreakoutCard key={b.symbol} b={b} />)}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
