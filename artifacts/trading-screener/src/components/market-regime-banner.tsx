import React from "react";
import { useQuery } from "@tanstack/react-query";
import { AreaChart, Area, ResponsiveContainer, YAxis } from "recharts";
import { ShieldCheck, AlertTriangle, Shield, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export interface RegimeData {
  ok: boolean;
  price: number;
  source?: string;
  ema20: number;
  ema50: number;
  ema200: number;
  aboveEma20: boolean;
  aboveEma50: boolean;
  aboveEma200: boolean;
  goldenCross: boolean;
  ema50Slope: number;
  regime: "BULL" | "CAUTION" | "BEAR" | "RECOVERY";
  signal: "BULL" | "BEAR" | "SIDEWAYS";
  advice: string;
  changePct: number;
  weekChangePct: number;
  high52w: number;
  low52w: number;
  positionIn52w: number;
  sparkline: { date: string; close: number }[];
  asOf: string;
  error?: string;
}

interface Props {
  showFilter?: boolean;
  filterEnabled?: boolean;
  onFilterChange?: (enabled: boolean) => void;
}

const REGIME_CONFIG = {
  BULL: {
    label: "Bull Market",
    bg: "bg-emerald-950/50",
    border: "border-emerald-500/30",
    pill: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
    icon: <ShieldCheck className="h-3.5 w-3.5" />,
    crossLabel: "Golden Cross Active",
    crossColor: "text-emerald-400",
    chartColor: "#10b981",
    barColor: "bg-emerald-500",
    filterLabel: "Bull Regime Filter",
    filterClass: "bg-emerald-500/20 text-emerald-300 border-emerald-500/50 hover:bg-emerald-500/30",
  },
  CAUTION: {
    label: "Caution Zone",
    bg: "bg-amber-950/40",
    border: "border-amber-500/30",
    pill: "bg-amber-500/20 text-amber-300 border-amber-500/40",
    icon: <AlertTriangle className="h-3.5 w-3.5" />,
    crossLabel: "Death Cross Active",
    crossColor: "text-amber-400",
    chartColor: "#f59e0b",
    barColor: "bg-amber-500",
    filterLabel: "Quality Filter (Score ≥ 4)",
    filterClass: "bg-amber-500/20 text-amber-300 border-amber-500/50 hover:bg-amber-500/30",
  },
  BEAR: {
    label: "Bear Market",
    bg: "bg-rose-950/40",
    border: "border-rose-500/30",
    pill: "bg-rose-500/20 text-rose-300 border-rose-500/40",
    icon: <Shield className="h-3.5 w-3.5" />,
    crossLabel: "Death Cross Active",
    crossColor: "text-rose-400",
    chartColor: "#f43f5e",
    barColor: "bg-rose-500",
    filterLabel: "Bear Regime Filter",
    filterClass: "bg-rose-500/20 text-rose-300 border-rose-500/50 hover:bg-rose-500/30",
  },
  RECOVERY: {
    label: "Recovery",
    bg: "bg-blue-950/40",
    border: "border-blue-500/30",
    pill: "bg-blue-500/20 text-blue-300 border-blue-500/40",
    icon: <TrendingUp className="h-3.5 w-3.5" />,
    crossLabel: "EMA50 > EMA200",
    crossColor: "text-blue-400",
    chartColor: "#3b82f6",
    barColor: "bg-blue-500",
    filterLabel: "Quality Filter (Score ≥ 4)",
    filterClass: "bg-blue-500/20 text-blue-300 border-blue-500/50 hover:bg-blue-500/30",
  },
} as const;

export function useRegime() {
  return useQuery<RegimeData>({
    queryKey: ["market-regime"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/market/regime`);
      if (!r.ok) throw new Error("Failed to fetch regime");
      return r.json();
    },
    staleTime: 60_000,
    retry: 1,
    refetchInterval: 30_000,
  });
}

export function MarketRegimeBanner({ showFilter, filterEnabled, onFilterChange }: Props) {
  const { data, isLoading } = useRegime();

  if (isLoading) {
    return <div className="h-[88px] rounded-lg border border-border bg-card/40 animate-pulse" />;
  }
  if (!data?.ok || !data.regime) return null;

  const cfg = REGIME_CONFIG[data.regime];

  const sparkMin = Math.min(...data.sparkline.map(d => d.close)) * 0.9985;
  const sparkMax = Math.max(...data.sparkline.map(d => d.close)) * 1.0015;

  const changeColor = (v: number) => v >= 0 ? "text-emerald-400" : "text-rose-400";
  const changeSign  = (v: number) => v >= 0 ? "▲" : "▼";

  return (
    <div className={`rounded-lg border ${cfg.bg} ${cfg.border} px-4 py-3`}>
      <div className="flex flex-col lg:flex-row lg:items-center gap-3 lg:gap-5">

        {/* ── Nifty price block ── */}
        <div className="shrink-0">
          <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground font-medium uppercase tracking-wide mb-0.5">
            <span>Nifty 50</span>
            {data.source && (
              <span className={`text-[8px] px-1 py-0.5 rounded border ${
                data.source === "FYERS"
                  ? "text-emerald-400 border-emerald-500/30 bg-emerald-500/10"
                  : "text-amber-400 border-amber-500/30 bg-amber-500/10"
              }`}>
                {data.source}
              </span>
            )}
          </div>
          <div className="text-xl font-bold font-mono leading-none">
            {data.price.toLocaleString("en-IN")}
          </div>
          <div className="flex items-center gap-2 mt-1">
            <span className={`text-[11px] font-mono font-semibold ${changeColor(data.changePct)}`}>
              {changeSign(data.changePct)}{Math.abs(data.changePct)}%
            </span>
            <span className="text-[9px] text-muted-foreground">1d</span>
            <span className={`text-[11px] font-mono font-semibold ${changeColor(data.weekChangePct)}`}>
              {changeSign(data.weekChangePct)}{Math.abs(data.weekChangePct)}%
            </span>
            <span className="text-[9px] text-muted-foreground">1w</span>
          </div>
        </div>

        {/* ── Regime pill ── */}
        <div className="shrink-0 flex flex-col gap-1">
          <div className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-bold ${cfg.pill}`}>
            {cfg.icon}
            {cfg.label}
          </div>
          <div className={`text-[10px] font-semibold ${cfg.crossColor} pl-0.5`}>
            {cfg.crossLabel}
          </div>
        </div>

        {/* ── Sparkline ── */}
        <div className="flex-1 min-w-0 h-10 hidden sm:block">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data.sparkline} margin={{ top: 1, right: 0, left: 0, bottom: 1 }}>
              <defs>
                <linearGradient id="regimeSparkGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%"  stopColor={cfg.chartColor} stopOpacity={0.35} />
                  <stop offset="95%" stopColor={cfg.chartColor} stopOpacity={0}    />
                </linearGradient>
              </defs>
              <YAxis domain={[sparkMin, sparkMax]} hide />
              <Area
                type="monotone"
                dataKey="close"
                stroke={cfg.chartColor}
                strokeWidth={1.5}
                fill="url(#regimeSparkGrad)"
                dot={false}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        {/* ── Right: EMA values + 52w bar + advice + filter ── */}
        <div className="shrink-0 flex flex-col gap-1.5 lg:min-w-[280px]">
          {/* EMA row */}
          <div className="flex items-center gap-4 text-[11px]">
            <div>
              <span className="text-muted-foreground">EMA50 </span>
              <span className={`font-mono font-semibold ${data.aboveEma50 ? "text-emerald-400" : "text-rose-400"}`}>
                {data.ema50.toLocaleString("en-IN")}
              </span>
            </div>
            <div>
              <span className="text-muted-foreground">EMA200 </span>
              <span className={`font-mono font-semibold ${data.aboveEma200 ? "text-emerald-400" : "text-rose-400"}`}>
                {data.ema200.toLocaleString("en-IN")}
              </span>
            </div>
          </div>

          {/* 52-week position */}
          <div>
            <div className="flex justify-between text-[9px] text-muted-foreground mb-0.5">
              <span>52w L {data.low52w.toLocaleString("en-IN")}</span>
              <span className="text-white/50 font-semibold">{data.positionIn52w}% of range</span>
              <span>H {data.high52w.toLocaleString("en-IN")}</span>
            </div>
            <div className="h-1 bg-white/10 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${cfg.barColor}`}
                style={{ width: `${data.positionIn52w}%` }}
              />
            </div>
          </div>

          {/* Advice */}
          <p className="text-[10px] text-muted-foreground leading-relaxed line-clamp-2">{data.advice}</p>

          {/* Filter toggle */}
          {showFilter && (
            <Button
              size="sm"
              variant={filterEnabled ? "default" : "outline"}
              className={`h-7 px-2.5 text-[11px] gap-1.5 self-start ${filterEnabled ? cfg.filterClass : ""}`}
              onClick={() => onFilterChange?.(!filterEnabled)}
            >
              <ShieldCheck className="h-3 w-3" />
              {filterEnabled ? `${cfg.filterLabel} ON` : cfg.filterLabel}
            </Button>
          )}
        </div>

      </div>
    </div>
  );
}
