import React, { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ScatterChart, Scatter, XAxis, YAxis, ZAxis,
  Tooltip, ResponsiveContainer, ReferenceLine, CartesianGrid, Label,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Link } from "wouter";
import {
  Target, Trophy, RefreshCw, Info, TrendingUp,
  ChevronUp, ChevronDown, Minus,
} from "lucide-react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

// ─── Types ────────────────────────────────────────────────────────────────────

interface RRPoint {
  symbol: string;
  name: string;
  sector: string;
  price: number;
  vwap: number;
  risk: number;
  reward: number;
  rrRatio: number;
  score: number;
  vwapSignal: "BULLISH" | "NEUTRAL" | "BEARISH";
  slope: "rising" | "falling" | "flat";
  isPullback: boolean;
  orderFlowBias: "BUYING" | "SELLING" | "BALANCED";
  mtfAlignment: string;
  pos52w: number;
  distToHigh52w: number | null;
}

interface HeatmapData {
  points: RRPoint[];
  count: number;
  scannedAt: string;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const SCORE_COLORS: [number, string][] = [
  [6,  "#10b981"],  // emerald  — score 6+
  [4,  "#3b82f6"],  // blue     — score 4-5
  [2,  "#f59e0b"],  // amber    — score 2-3
  [0,  "#6b7280"],  // gray     — score 0-1
  [-2, "#f97316"],  // orange   — score -2 to -1
  [-99,"#f43f5e"],  // rose     — score < -2
];

function scoreColor(score: number): string {
  for (const [min, color] of SCORE_COLORS) {
    if (score >= min) return color;
  }
  return "#f43f5e";
}

function scoreLabel(score: number): string {
  if (score >= 6) return "Strong";
  if (score >= 4) return "Good";
  if (score >= 2) return "Moderate";
  if (score >= 0) return "Weak";
  if (score >= -2) return "Bearish";
  return "Strong Bear";
}

// ─── Custom scatter dot ───────────────────────────────────────────────────────

function ScatterDot(props: any) {
  const { cx, cy, payload } = props;
  if (cx === undefined || cy === undefined) return null;
  const r = 4 + (payload.score ?? 0) * 0.9;
  return (
    <circle
      cx={cx}
      cy={cy}
      r={r}
      fill={scoreColor(payload.score ?? 0)}
      fillOpacity={0.82}
      stroke="rgba(0,0,0,0.3)"
      strokeWidth={0.5}
    />
  );
}

// ─── Custom tooltip ───────────────────────────────────────────────────────────

function RRTooltip({ active, payload }: any) {
  if (!active || !payload?.length) return null;
  const d: RRPoint = payload[0].payload;
  const rrGood = d.rrRatio >= 1;

  return (
    <div className="bg-slate-900 border border-white/15 rounded-xl p-3.5 shadow-2xl min-w-[200px] max-w-[240px]">
      <div className="flex items-center justify-between mb-2">
        <span className="font-bold text-sm text-white">{d.symbol}</span>
        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${rrGood ? "bg-emerald-500/20 text-emerald-300" : "bg-rose-500/20 text-rose-300"}`}>
          R:R {d.rrRatio.toFixed(2)}
        </span>
      </div>
      <p className="text-[10px] text-muted-foreground mb-2.5 leading-tight">{d.name} · {d.sector}</p>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
        <div className="text-muted-foreground">Price</div>
        <div className="font-mono text-right">₹{d.price.toLocaleString("en-IN")}</div>
        <div className="text-muted-foreground">Reward ↑</div>
        <div className="font-mono text-right text-emerald-400">+{d.reward.toFixed(2)}%</div>
        <div className="text-muted-foreground">Risk ↓</div>
        <div className="font-mono text-right text-rose-400">−{d.risk.toFixed(2)}%</div>
        <div className="text-muted-foreground">VWAP dist</div>
        <div className="font-mono text-right">{d.price > d.vwap ? "+" : ""}{((d.price - d.vwap) / d.vwap * 100).toFixed(2)}%</div>
        <div className="text-muted-foreground">Score</div>
        <div className="font-mono text-right" style={{ color: scoreColor(d.score) }}>{d.score}/8 · {scoreLabel(d.score)}</div>
        <div className="text-muted-foreground">52w pos</div>
        <div className="font-mono text-right">{d.pos52w.toFixed(0)}%</div>
      </div>
      {d.isPullback && (
        <div className="mt-2 pt-2 border-t border-white/10 text-[10px] text-amber-400 font-semibold">📈 VWAP Pullback Setup</div>
      )}
      <div className="mt-2 text-[10px] text-muted-foreground">
        Slope: <span className={d.slope === "rising" ? "text-emerald-400" : d.slope === "falling" ? "text-rose-400" : "text-muted-foreground"}>{d.slope}</span>
        {" · "}Flow: <span className={d.orderFlowBias === "BUYING" ? "text-emerald-400" : d.orderFlowBias === "SELLING" ? "text-rose-400" : "text-muted-foreground"}>{d.orderFlowBias.toLowerCase()}</span>
      </div>
    </div>
  );
}

// ─── Slope icon ───────────────────────────────────────────────────────────────

function SlopeIcon({ slope }: { slope: string }) {
  if (slope === "rising")  return <ChevronUp   className="h-3 w-3 text-emerald-400 shrink-0" />;
  if (slope === "falling") return <ChevronDown className="h-3 w-3 text-rose-400 shrink-0" />;
  return <Minus className="h-3 w-3 text-muted-foreground shrink-0" />;
}

// ─── Main component ───────────────────────────────────────────────────────────

export function RrHeatmap() {
  const [minScore, setMinScore] = useState(0);
  const [sectorFilter, setSectorFilter] = useState("ALL");
  const [showPullbackOnly, setShowPullbackOnly] = useState(false);

  const { data, isLoading, refetch, isFetching } = useQuery<HeatmapData>({
    queryKey: ["rr-heatmap"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/screener/rr-heatmap`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    staleTime: 60_000,
    refetchInterval: 30_000,
  });

  const sectors = useMemo(() => {
    if (!data) return ["ALL"];
    return ["ALL", ...Array.from(new Set(data.points.map(p => p.sector))).sort()];
  }, [data]);

  const filtered = useMemo(() => {
    if (!data) return [];
    return data.points.filter(p =>
      p.score >= minScore &&
      (sectorFilter === "ALL" || p.sector === sectorFilter) &&
      (!showPullbackOnly || p.isPullback)
    );
  }, [data, minScore, sectorFilter, showPullbackOnly]);

  // Max domain for chart axes
  const maxAxis = useMemo(() => {
    if (!filtered.length) return 6;
    const maxVal = Math.max(...filtered.map(p => Math.max(p.risk, p.reward)));
    return Math.ceil(Math.max(maxVal, 4));
  }, [filtered]);

  // Reference line data for R:R=1 diagonal (y=x from 0 to maxAxis)
  const diagData = [
    { x: 0, y: 0 },
    { x: maxAxis, y: maxAxis },
  ];

  const top20 = useMemo(() => [...filtered].sort((a, b) => b.rrRatio - a.rrRatio).slice(0, 20), [filtered]);

  return (
    <div className="space-y-4">
      {/* ── Header controls ── */}
      <Card>
        <CardHeader className="pb-3 border-b">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Target className="h-4 w-4 text-violet-400" />
              <span className="font-semibold">Risk:Reward Heatmap</span>
              {data && (
                <Badge variant="outline" className="text-[9px] border-violet-500/40 text-violet-400">
                  {filtered.length} stocks
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {/* Sector filter */}
              <select
                value={sectorFilter}
                onChange={e => setSectorFilter(e.target.value)}
                className="text-xs bg-background border border-border rounded-md px-2 py-1 text-foreground h-7"
              >
                {sectors.map(s => <option key={s} value={s}>{s}</option>)}
              </select>

              {/* Min score */}
              <select
                value={minScore}
                onChange={e => setMinScore(Number(e.target.value))}
                className="text-xs bg-background border border-border rounded-md px-2 py-1 text-foreground h-7"
              >
                <option value={0}>All Scores</option>
                <option value={2}>Score ≥ 2</option>
                <option value={4}>Score ≥ 4</option>
                <option value={6}>Score ≥ 6</option>
              </select>

              {/* Pullback toggle */}
              <button
                onClick={() => setShowPullbackOnly(p => !p)}
                className={`text-xs px-2.5 py-1 rounded-md border transition-colors h-7 ${
                  showPullbackOnly
                    ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                    : "border-border text-muted-foreground hover:text-foreground"
                }`}
              >
                📈 Pullback only
              </button>

              <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => refetch()} disabled={isFetching}>
                <RefreshCw className={`h-3 w-3 ${isFetching ? "animate-spin" : ""}`} />
                Refresh
              </Button>
            </div>
          </div>

          {/* Legend */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 mt-3 text-[10px] text-muted-foreground">
            <div className="flex items-center gap-1.5">
              <Info className="h-3 w-3" />
              <span><span className="text-white/60">X = Risk</span> — distance price can fall to VWAP lower band (−1σ)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <TrendingUp className="h-3 w-3" />
              <span><span className="text-white/60">Y = Reward</span> — distance price can rise to VWAP upper band (+1σ)</span>
            </div>
            <div className="flex items-center gap-1">
              <span className="text-white/60">Color:</span>
              {SCORE_COLORS.map(([min, color], i) => (
                <span key={min} className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full inline-block" style={{ backgroundColor: color }} />
                  <span>{["Weak","Mod","Good","Strong"][i]}</span>
                </span>
              )).reverse()}
            </div>
            <div className="flex items-center gap-1"><span className="text-white/60">Size</span> = Score (bigger = stronger setup)</div>
          </div>
        </CardHeader>

        <CardContent className="pt-4 pb-3">
          {isLoading ? (
            <Skeleton className="h-[420px] w-full" />
          ) : !data || filtered.length === 0 ? (
            <div className="h-[420px] flex items-center justify-center text-muted-foreground text-sm">
              No stocks match the current filters.
            </div>
          ) : (
            <div className="relative">
              {/* Quadrant labels */}
              <div className="absolute top-2 left-16 text-[9px] text-emerald-400/60 font-bold uppercase tracking-widest pointer-events-none">
                ▲ Best R:R
              </div>
              <div className="absolute bottom-10 right-4 text-[9px] text-rose-400/60 font-bold uppercase tracking-widest pointer-events-none">
                Poor R:R ▼
              </div>

              <div style={{ height: 420 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <ScatterChart margin={{ top: 24, right: 24, bottom: 32, left: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                    <XAxis
                      type="number"
                      dataKey="risk"
                      domain={[0, maxAxis]}
                      tick={{ fontSize: 10, fill: "#64748b" }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={v => `${v}%`}
                    >
                      <Label value="← Risk (% to VWAP lower band)" offset={-12} position="insideBottom" style={{ fontSize: 10, fill: "#64748b" }} />
                    </XAxis>
                    <YAxis
                      type="number"
                      dataKey="reward"
                      domain={[0, maxAxis]}
                      tick={{ fontSize: 10, fill: "#64748b" }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={v => `${v}%`}
                      width={40}
                    >
                      <Label value="Reward (% to VWAP upper band) →" angle={-90} position="insideLeft" offset={14} style={{ fontSize: 10, fill: "#64748b" }} />
                    </YAxis>
                    <ZAxis range={[30, 200]} />
                    <Tooltip content={<RRTooltip />} cursor={{ strokeDasharray: "4 4", stroke: "rgba(255,255,255,0.15)" }} />

                    {/* R:R = 1 reference line (diagonal) */}
                    <Scatter
                      data={diagData}
                      fill="none"
                      line={{ stroke: "rgba(255,255,255,0.15)", strokeWidth: 1, strokeDasharray: "6 4" }}
                      shape={() => null as any}
                      legendType="none"
                    />

                    {/* R:R = 2 reference line */}
                    <Scatter
                      data={[{ x: 0, y: 0 }, { x: maxAxis / 2, y: maxAxis }]}
                      fill="none"
                      line={{ stroke: "rgba(16,185,129,0.12)", strokeWidth: 1, strokeDasharray: "3 6" }}
                      shape={() => null as any}
                      legendType="none"
                    />

                    {/* Main data points */}
                    <Scatter
                      data={filtered}
                      shape={<ScatterDot />}
                    />
                  </ScatterChart>
                </ResponsiveContainer>
              </div>

              {/* R:R ratio annotation labels on diagonal lines */}
              <div className="flex gap-6 justify-end text-[9px] text-muted-foreground mt-1 pr-4">
                <span className="flex items-center gap-1">
                  <span className="inline-block w-5 border-t border-dashed border-white/20" />
                  R:R = 1:1
                </span>
                <span className="flex items-center gap-1">
                  <span className="inline-block w-5 border-t border-dashed border-emerald-500/30" />
                  R:R = 2:1
                </span>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Top R:R table ── */}
      {!isLoading && top20.length > 0 && (
        <Card>
          <CardHeader className="pb-3 border-b">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Trophy className="h-4 w-4 text-amber-400" />
              Top {top20.length} by Risk:Reward Ratio
            </CardTitle>
            <CardDescription className="text-xs">Stocks with the best upside-to-risk ratio based on VWAP bands · hover dots on chart for details</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[10px] text-muted-foreground uppercase tracking-wide border-b border-border">
                    <th className="text-left py-2 pl-5 font-medium w-8">#</th>
                    <th className="text-left py-2 font-medium">Symbol</th>
                    <th className="text-right py-2 font-medium">Price</th>
                    <th className="text-right py-2 font-medium">R:R</th>
                    <th className="text-right py-2 font-medium text-emerald-400/80">Reward</th>
                    <th className="text-right py-2 font-medium text-rose-400/80">Risk</th>
                    <th className="text-right py-2 font-medium">Score</th>
                    <th className="text-right py-2 font-medium">52w Pos</th>
                    <th className="text-center py-2 font-medium">Slope</th>
                    <th className="text-right py-2 pr-5 font-medium">Sector</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {top20.map((p, i) => (
                    <tr
                      key={p.symbol}
                      className={`hover:bg-muted/30 transition-colors ${p.isPullback ? "bg-amber-950/10" : ""}`}
                    >
                      <td className="py-2 pl-5 text-muted-foreground">{i + 1}</td>
                      <td className="py-2">
                        <div className="flex items-center gap-1.5">
                          {i === 0 && <Trophy className="h-3 w-3 text-amber-400 shrink-0" />}
                          <Link href={`/stocks/${p.symbol}`} className="font-semibold hover:underline hover:text-primary">
                            {p.symbol}
                          </Link>
                          {p.isPullback && (
                            <span className="text-[9px] px-1 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30">PB</span>
                          )}
                        </div>
                        <div className="text-[10px] text-muted-foreground truncate max-w-[140px]">{p.name}</div>
                      </td>
                      <td className="py-2 text-right font-mono">₹{p.price.toLocaleString("en-IN")}</td>
                      <td className="py-2 text-right">
                        <span className={`font-bold font-mono text-sm ${p.rrRatio >= 2 ? "text-emerald-400" : p.rrRatio >= 1 ? "text-blue-400" : "text-rose-400"}`}>
                          {p.rrRatio.toFixed(2)}
                        </span>
                      </td>
                      <td className="py-2 text-right font-mono text-emerald-400">+{p.reward.toFixed(2)}%</td>
                      <td className="py-2 text-right font-mono text-rose-400">−{p.risk.toFixed(2)}%</td>
                      <td className="py-2 text-right">
                        <span className="font-bold font-mono" style={{ color: scoreColor(p.score) }}>{p.score}</span>
                      </td>
                      <td className="py-2 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <div className="w-12 h-1 bg-muted rounded-full overflow-hidden">
                            <div className="h-full bg-blue-400 rounded-full" style={{ width: `${p.pos52w}%` }} />
                          </div>
                          <span className="text-muted-foreground font-mono">{p.pos52w.toFixed(0)}%</span>
                        </div>
                      </td>
                      <td className="py-2">
                        <div className="flex justify-center">
                          <SlopeIcon slope={p.slope} />
                        </div>
                      </td>
                      <td className="py-2 pr-5 text-right text-muted-foreground truncate max-w-[100px]">{p.sector}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
