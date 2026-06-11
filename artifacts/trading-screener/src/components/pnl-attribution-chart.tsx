import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  CartesianGrid, Legend, ReferenceLine, Cell,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { TrendingUp, TrendingDown, Trophy, BarChart3, LayoutGrid } from "lucide-react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

// ─── Types ────────────────────────────────────────────────────────────────────

interface WeekRow {
  week: string;
  weekStart: string;
  vwapPullback: number;
  rsiBounce: number;
  goldenCross: number;
  bbSqueeze: number;
  volBreakout: number;
  total: number;
}

interface SetupStat {
  key: string;
  label: string;
  totalPnl: number;
  trades: number;
  wins: number;
  winRate: number;
  avgPnlPct: number;
}

interface SectorStat {
  sector: string;
  totalPnl: number;
  trades: number;
  wins: number;
  winRate: number;
}

interface AttributionData {
  source: "live" | "demo";
  weeks: WeekRow[];
  bySetup: SetupStat[];
  bySector: SectorStat[];
  summary: {
    totalPnl: number;
    totalTrades: number;
    winRate: number;
    bestSetup: string;
    bestSector: string;
  };
}

// ─── Constants ────────────────────────────────────────────────────────────────

const SETUP_COLORS: Record<string, string> = {
  vwapPullback: "#8b5cf6",
  rsiBounce:    "#3b82f6",
  goldenCross:  "#10b981",
  bbSqueeze:    "#f59e0b",
  volBreakout:  "#f97316",
};

const SETUP_LABELS: Record<string, string> = {
  vwapPullback: "VWAP Pullback",
  rsiBounce:    "RSI Bounce",
  goldenCross:  "Golden Cross",
  bbSqueeze:    "BB Squeeze",
  volBreakout:  "Vol Breakout",
};

const WEEK_OPTIONS = [
  { label: "4w", value: 4 },
  { label: "8w", value: 8 },
  { label: "12w", value: 12 },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmtRs(v: number) {
  const abs = Math.abs(v);
  const sign = v < 0 ? "-" : "+";
  if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(1)}L`;
  if (abs >= 1000)   return `${sign}₹${(abs / 1000).toFixed(1)}K`;
  return `${sign}₹${abs.toFixed(0)}`;
}

function pnlColor(v: number) {
  return v >= 0 ? "text-emerald-400" : "text-rose-400";
}

// ─── Custom tooltip ───────────────────────────────────────────────────────────

function StackedTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const total = payload.reduce((s: number, p: any) => s + (p.value ?? 0), 0);
  return (
    <div className="bg-slate-900 border border-white/10 rounded-lg p-3 shadow-xl min-w-[160px]">
      <p className="text-xs font-semibold text-white/70 mb-2">{label}</p>
      {payload.map((p: any) => p.value !== 0 && (
        <div key={p.dataKey} className="flex justify-between items-center gap-4 text-[11px]">
          <span style={{ color: p.fill }}>{SETUP_LABELS[p.dataKey] ?? p.dataKey}</span>
          <span className={`font-mono font-bold ${p.value >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
            {fmtRs(p.value)}
          </span>
        </div>
      ))}
      <div className="flex justify-between items-center gap-4 text-[11px] mt-2 pt-2 border-t border-white/10">
        <span className="text-white/50">Week total</span>
        <span className={`font-mono font-bold ${pnlColor(total)}`}>{fmtRs(total)}</span>
      </div>
    </div>
  );
}

function SectorTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const d = payload[0];
  return (
    <div className="bg-slate-900 border border-white/10 rounded-lg p-3 shadow-xl">
      <p className="text-xs font-semibold text-white/70 mb-1">{label}</p>
      <p className={`text-sm font-bold font-mono ${pnlColor(d.value)}`}>{fmtRs(d.value)}</p>
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export function PnlAttributionChart() {
  const [weeks, setWeeks]   = useState(12);
  const [view, setView]     = useState<"strategy" | "sector">("strategy");

  const { data, isLoading } = useQuery<AttributionData>({
    queryKey: ["pnl-attribution", weeks],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/portfolio/pnl-attribution?weeks=${weeks}`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    staleTime: 60_000,
    refetchInterval: 30_000,
  });

  return (
    <Card>
      <CardHeader className="pb-4 border-b">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <CardTitle className="text-base flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-violet-400" />
                P&amp;L Attribution
              </CardTitle>
              {data && (
                <Badge
                  variant="outline"
                  className={`text-[9px] px-1.5 ${
                    data.source === "live"
                      ? "border-emerald-500/40 text-emerald-400"
                      : "border-amber-500/40 text-amber-400"
                  }`}
                >
                  {data.source === "live" ? "Live trades" : "Demo data"}
                </Badge>
              )}
            </div>
            <CardDescription className="text-xs mt-0.5">
              Weekly P&amp;L broken down by strategy and sector
            </CardDescription>
          </div>

          {/* Controls */}
          <div className="flex items-center gap-2 shrink-0">
            {/* View toggle */}
            <div className="flex items-center rounded-md border border-border overflow-hidden text-[11px]">
              <button
                className={`px-2.5 py-1 flex items-center gap-1 transition-colors ${view === "strategy" ? "bg-violet-500/20 text-violet-300" : "text-muted-foreground hover:text-foreground"}`}
                onClick={() => setView("strategy")}
              >
                <BarChart3 className="h-3 w-3" />Strategy
              </button>
              <button
                className={`px-2.5 py-1 flex items-center gap-1 border-l border-border transition-colors ${view === "sector" ? "bg-violet-500/20 text-violet-300" : "text-muted-foreground hover:text-foreground"}`}
                onClick={() => setView("sector")}
              >
                <LayoutGrid className="h-3 w-3" />Sector
              </button>
            </div>

            {/* Week range */}
            <div className="flex items-center rounded-md border border-border overflow-hidden text-[11px]">
              {WEEK_OPTIONS.map((opt, i) => (
                <button
                  key={opt.value}
                  className={`px-2.5 py-1 transition-colors ${i > 0 ? "border-l border-border" : ""} ${weeks === opt.value ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                  onClick={() => setWeeks(opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Summary stat row */}
        {isLoading ? (
          <div className="flex gap-6 mt-3"><Skeleton className="h-9 w-24" /><Skeleton className="h-9 w-24" /><Skeleton className="h-9 w-24" /><Skeleton className="h-9 w-24" /></div>
        ) : data && (
          <div className="flex flex-wrap gap-x-8 gap-y-2 mt-3">
            {[
              { label: "Total P&L", value: fmtRs(data.summary.totalPnl), cls: pnlColor(data.summary.totalPnl) },
              { label: "Win Rate",  value: `${data.summary.winRate}%`, cls: data.summary.winRate >= 55 ? "text-emerald-400" : "text-amber-400" },
              { label: "Trades",   value: data.summary.totalTrades.toString(), cls: "text-foreground" },
              { label: "Best Strategy", value: data.summary.bestSetup, cls: "text-violet-400" },
              { label: "Best Sector",  value: data.summary.bestSector, cls: "text-blue-400" },
            ].map(stat => (
              <div key={stat.label}>
                <p className="text-[10px] text-muted-foreground uppercase tracking-wide">{stat.label}</p>
                <p className={`text-sm font-bold font-mono ${stat.cls}`}>{stat.value}</p>
              </div>
            ))}
          </div>
        )}
      </CardHeader>

      <CardContent className="pt-4 pb-2">
        {isLoading ? (
          <Skeleton className="h-52 w-full" />
        ) : !data ? (
          <div className="h-52 flex items-center justify-center text-muted-foreground text-sm">Failed to load attribution data.</div>
        ) : view === "strategy" ? (
          <div className="space-y-6">
            {/* ── Stacked weekly bar ── */}
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.weeks} margin={{ top: 4, right: 8, left: 0, bottom: 0 }} barCategoryGap="20%">
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="week" tick={{ fontSize: 10, fill: "#64748b" }} axisLine={false} tickLine={false} />
                  <YAxis
                    tick={{ fontSize: 10, fill: "#64748b" }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={v => v >= 1000 ? `${(v/1000).toFixed(0)}K` : v < -1000 ? `${(v/1000).toFixed(0)}K` : String(v)}
                    width={42}
                  />
                  <Tooltip content={<StackedTooltip />} cursor={{ fill: "rgba(255,255,255,0.04)" }} />
                  <ReferenceLine y={0} stroke="rgba(255,255,255,0.15)" strokeWidth={1} />
                  {(Object.keys(SETUP_COLORS) as string[]).map(key => (
                    <Bar key={key} dataKey={key} stackId="a" fill={SETUP_COLORS[key]} radius={key === "volBreakout" ? [3, 3, 0, 0] : undefined} maxBarSize={48} isAnimationActive={false} />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* ── Strategy table ── */}
            <div className="overflow-x-auto -mx-2">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[10px] text-muted-foreground uppercase tracking-wide border-b border-border">
                    <th className="text-left pb-2 pl-2 font-medium">Strategy</th>
                    <th className="text-right pb-2 font-medium">Total P&L</th>
                    <th className="text-right pb-2 font-medium">Trades</th>
                    <th className="text-right pb-2 font-medium">Win %</th>
                    <th className="text-right pb-2 pr-2 font-medium">Avg P&L %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {data.bySetup.map((s, i) => (
                    <tr key={s.key} className="hover:bg-muted/30 transition-colors">
                      <td className="py-2 pl-2">
                        <div className="flex items-center gap-2">
                          {i === 0 && <Trophy className="h-3 w-3 text-amber-400 shrink-0" />}
                          <div className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: SETUP_COLORS[s.key] ?? "#888" }} />
                          <span className="font-medium text-foreground">{s.label}</span>
                        </div>
                      </td>
                      <td className={`py-2 text-right font-mono font-bold ${pnlColor(s.totalPnl)}`}>{fmtRs(s.totalPnl)}</td>
                      <td className="py-2 text-right text-muted-foreground">{s.trades}</td>
                      <td className={`py-2 text-right font-mono ${s.winRate >= 60 ? "text-emerald-400" : s.winRate >= 50 ? "text-amber-400" : "text-rose-400"}`}>{s.winRate}%</td>
                      <td className={`py-2 pr-2 text-right font-mono ${pnlColor(s.avgPnlPct)}`}>{s.avgPnlPct > 0 ? "+" : ""}{s.avgPnlPct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {/* ── Sector horizontal bar ── */}
            <div style={{ height: `${Math.max(160, data.bySector.length * 36)}px` }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data.bySector}
                  layout="vertical"
                  margin={{ top: 0, right: 60, left: 72, bottom: 0 }}
                  barCategoryGap="25%"
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" horizontal={false} />
                  <XAxis
                    type="number"
                    tick={{ fontSize: 10, fill: "#64748b" }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={v => v >= 1000 ? `${(v/1000).toFixed(0)}K` : v <= -1000 ? `${(v/1000).toFixed(0)}K` : String(v)}
                  />
                  <YAxis type="category" dataKey="sector" tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={68} />
                  <Tooltip content={<SectorTooltip />} cursor={{ fill: "rgba(255,255,255,0.04)" }} />
                  <ReferenceLine x={0} stroke="rgba(255,255,255,0.15)" strokeWidth={1} />
                  <Bar dataKey="totalPnl" maxBarSize={22} radius={[0, 3, 3, 0]} isAnimationActive={false}>
                    {data.bySector.map((entry) => (
                      <Cell key={entry.sector} fill={entry.totalPnl >= 0 ? "#10b981" : "#f43f5e"} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* ── Sector table ── */}
            <div className="overflow-x-auto -mx-2">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[10px] text-muted-foreground uppercase tracking-wide border-b border-border">
                    <th className="text-left pb-2 pl-2 font-medium">Sector</th>
                    <th className="text-right pb-2 font-medium">Total P&L</th>
                    <th className="text-right pb-2 font-medium">Trades</th>
                    <th className="text-right pb-2 pr-2 font-medium">Win %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {data.bySector.map((s, i) => (
                    <tr key={s.sector} className="hover:bg-muted/30 transition-colors">
                      <td className="py-2 pl-2">
                        <div className="flex items-center gap-2">
                          {i === 0 && <Trophy className="h-3 w-3 text-amber-400 shrink-0" />}
                          <span className="font-medium text-foreground">{s.sector}</span>
                        </div>
                      </td>
                      <td className={`py-2 text-right font-mono font-bold ${pnlColor(s.totalPnl)}`}>{fmtRs(s.totalPnl)}</td>
                      <td className="py-2 text-right text-muted-foreground">{s.trades}</td>
                      <td className={`py-2 pr-2 text-right font-mono ${s.winRate >= 60 ? "text-emerald-400" : s.winRate >= 50 ? "text-amber-400" : "text-rose-400"}`}>{s.winRate}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
