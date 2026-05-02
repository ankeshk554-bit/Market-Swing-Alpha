import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  LineChart, Line, Legend, RadarChart, Radar, PolarGrid, PolarAngleAxis, PolarRadiusAxis,
} from "recharts";
import { Trophy, TrendingUp, Target, Shield, Zap, Activity, BarChart2, Star } from "lucide-react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

/* ── Types ────────────────────────────────────────────────── */
interface StrategyEntry {
  rank: number; medal: string | null; name: string;
  direction: "BULLISH" | "BEARISH"; description: string;
  winRate: number; avgReturn: number; avgLoss: number;
  avgHoldingDays: number; maxDrawdown: number; sharpeRatio: number;
  totalHistoricalTrades: number; expectedValue: number;
  simulatedFinalCapital: number; simulatedReturn: number;
  equityCurve: number[];
  realTrades: number; realWins: number; realWinRate: number | null;
  realTotalPnl: number | null; realBestPnlPct: number | null;
  realWorstPnlPct: number | null; realTargetHits: number; realStopHits: number;
  activeSignalCount: number; score: number;
}
interface Meta {
  startingCapital: number; totalSetups: number;
  bestStrategy: string | null; topSimulatedReturn: number;
}

/* ── Helpers ──────────────────────────────────────────────── */
const fmt = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 0 });
const sign = (n: number) => (n >= 0 ? "+" : "");
const pct = (n: number) => `${sign(n)}${n.toFixed(1)}%`;

function MiniSparkline({ data, positive }: { data: number[]; positive: boolean }) {
  const minV = Math.min(...data);
  const maxV = Math.max(...data);
  const range = maxV - minV || 1;
  const h = 36;
  const w = 80;
  const pts = data.map((v, i) => {
    const x = (i / (data.length - 1)) * w;
    const y = h - ((v - minV) / range) * h;
    return `${x},${y}`;
  }).join(" ");
  return (
    <svg width={w} height={h} className="overflow-visible">
      <polyline points={pts} fill="none" stroke={positive ? "#10b981" : "#f43f5e"} strokeWidth={1.5} />
    </svg>
  );
}

function StatBar({ value, max, color }: { value: number; max: number; color: string }) {
  const pctWidth = Math.min(100, (value / max) * 100);
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 bg-muted rounded-full h-1.5">
        <div className="h-1.5 rounded-full transition-all" style={{ width: `${pctWidth}%`, background: color }} />
      </div>
    </div>
  );
}

type SortKey = "score" | "winRate" | "avgReturn" | "sharpeRatio" | "simulatedReturn" | "expectedValue";

/* ── Main ─────────────────────────────────────────────────── */
export default function Leaderboard() {
  const [sortBy, setSortBy] = useState<SortKey>("score");
  const [selected, setSelected] = useState<string | null>(null);

  const { data, isLoading } = useQuery<{ leaderboard: StrategyEntry[]; meta: Meta }>({
    queryKey: ["leaderboard"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/leaderboard`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    refetchInterval: 60_000,
  });

  const entries = data?.leaderboard ?? [];
  const meta = data?.meta;

  const sorted = [...entries].sort((a, b) => (b[sortBy] as number) - (a[sortBy] as number));
  const top3 = entries.slice(0, 3);
  const selectedEntry = selected ? entries.find(e => e.name === selected) : null;

  /* Comparison bar chart */
  const barData = sorted.map(e => ({
    name: e.name.replace(" Breakout", "").replace(" Crossover", "").replace(" Bounce", ""),
    return: e.simulatedReturn,
    winRate: e.winRate,
    sharpe: e.sharpeRatio,
    ev: e.expectedValue,
  }));

  /* Radar data for selected entry */
  const radarData = selectedEntry ? [
    { axis: "Win Rate", value: selectedEntry.winRate },
    { axis: "Avg Return", value: Math.min(100, selectedEntry.avgReturn * 6) },
    { axis: "Sharpe", value: Math.min(100, selectedEntry.sharpeRatio * 45) },
    { axis: "Low Drawdown", value: Math.max(0, 100 + selectedEntry.maxDrawdown * 8) },
    { axis: "Expected Value", value: Math.min(100, selectedEntry.expectedValue * 12) },
    { axis: "Speed", value: Math.max(0, 100 - selectedEntry.avgHoldingDays * 4) },
  ] : [];

  const sortButtons: { key: SortKey; label: string }[] = [
    { key: "score", label: "Composite Score" },
    { key: "winRate", label: "Win Rate" },
    { key: "avgReturn", label: "Avg Return" },
    { key: "sharpeRatio", label: "Sharpe" },
    { key: "simulatedReturn", label: "₹10L Return" },
    { key: "expectedValue", label: "Expected Value" },
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div>
        <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
          <Trophy className="h-7 w-7 text-amber-400" /> Strategy Leaderboard
        </h1>
        <p className="text-muted-foreground text-sm mt-1">
          Every swing trading setup ranked by composite score — Win Rate, Sharpe, Expected Value &amp; simulated ₹10L return.
        </p>
      </div>

      {/* Top 3 Podium */}
      {isLoading ? (
        <div className="grid grid-cols-3 gap-3"><Skeleton className="h-44" /><Skeleton className="h-44" /><Skeleton className="h-44" /></div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {top3.map((e, i) => {
            const colors = ["border-amber-400/50 bg-amber-950/20", "border-slate-400/50 bg-slate-900/30", "border-orange-700/40 bg-orange-950/20"];
            const textColors = ["text-amber-400", "text-slate-400", "text-orange-600"];
            return (
              <Card
                key={e.name}
                className={`cursor-pointer border-2 transition-all ${colors[i]} ${selected === e.name ? "ring-2 ring-primary" : "hover:ring-1 hover:ring-primary/50"}`}
                onClick={() => setSelected(selected === e.name ? null : e.name)}
              >
                <CardContent className="p-4">
                  <div className="flex items-start justify-between mb-2">
                    <span className="text-2xl">{e.medal}</span>
                    <Badge variant="outline" className={`text-xs ${e.direction === "BULLISH" ? "border-emerald-500/40 text-emerald-400" : "border-rose-500/40 text-rose-400"}`}>
                      {e.direction}
                    </Badge>
                  </div>
                  <h3 className="font-bold text-sm leading-tight mb-1">{e.name}</h3>
                  <p className="text-xs text-muted-foreground mb-3 leading-relaxed line-clamp-2">{e.description}</p>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                    <div><span className="text-muted-foreground">Win Rate</span><br /><span className={`font-bold ${textColors[i]}`}>{e.winRate}%</span></div>
                    <div><span className="text-muted-foreground">Avg Return</span><br /><span className={`font-bold ${textColors[i]}`}>+{e.avgReturn}%</span></div>
                    <div><span className="text-muted-foreground">Sharpe</span><br /><span className={`font-bold ${textColors[i]}`}>{e.sharpeRatio}</span></div>
                    <div><span className="text-muted-foreground">₹10L → </span><br /><span className={`font-bold ${textColors[i]}`}>₹{fmt(e.simulatedFinalCapital)}</span></div>
                  </div>
                  <div className="mt-3 pt-2 border-t border-border/50">
                    <MiniSparkline data={e.equityCurve} positive={e.simulatedReturn >= 0} />
                    <span className={`text-xs font-semibold ${e.simulatedReturn >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                      {sign(e.simulatedReturn)}{e.simulatedReturn}% simulated
                    </span>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Selected strategy deep-dive */}
      {selectedEntry && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Radar */}
          <Card>
            <CardHeader className="pb-1">
              <CardTitle className="text-sm">{selectedEntry.name} — Strategy DNA</CardTitle>
              <CardDescription className="text-xs">{selectedEntry.description}</CardDescription>
            </CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={200}>
                <RadarChart data={radarData} outerRadius={70}>
                  <PolarGrid stroke="#1e293b" />
                  <PolarAngleAxis dataKey="axis" tick={{ fontSize: 10, fill: "#94a3b8" }} />
                  <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
                  <Radar dataKey="value" stroke="#14b8a6" fill="#14b8a6" fillOpacity={0.25} strokeWidth={2} />
                </RadarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
          {/* Equity simulation */}
          <Card>
            <CardHeader className="pb-1">
              <CardTitle className="text-sm">₹10L Simulation — {selectedEntry.totalHistoricalTrades} trades</CardTitle>
              <CardDescription className="text-xs">
                Compounding 10% position size · {selectedEntry.winRate}% win rate · {selectedEntry.avgHoldingDays}d avg hold
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={200}>
                <LineChart data={selectedEntry.equityCurve.map((v, i) => ({ t: i, v }))} margin={{ left: 0, right: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="t" hide />
                  <YAxis tick={{ fontSize: 10, fill: "#94a3b8" }} tickFormatter={v => `₹${(v / 1000).toFixed(0)}K`} domain={["auto", "auto"]} />
                  <Tooltip
                    contentStyle={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 8 }}
                    formatter={(v: number) => [`₹${fmt(v)}`, "Capital"]}
                    labelFormatter={(l: number) => `Trade #${l}`}
                  />
                  <Line dataKey="v" stroke="#14b8a6" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
              <div className="flex justify-between text-xs mt-2">
                <span className="text-muted-foreground">Start: ₹10,00,000</span>
                <span className={`font-semibold ${selectedEntry.simulatedReturn >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                  Final: ₹{fmt(selectedEntry.simulatedFinalCapital)} ({sign(selectedEntry.simulatedReturn)}{selectedEntry.simulatedReturn}%)
                </span>
              </div>
            </CardContent>
          </Card>
          {/* Real portfolio stats (if any) */}
          {selectedEntry.realTrades > 0 && (
            <Card className="md:col-span-2">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Activity className="h-4 w-4 text-primary" /> Real Virtual Portfolio Results
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 md:grid-cols-6 gap-4 text-center">
                  {[
                    { label: "Trades", value: selectedEntry.realTrades, color: "text-foreground" },
                    { label: "Win Rate", value: `${selectedEntry.realWinRate ?? 0}%`, color: "text-emerald-400" },
                    { label: "Total P&L", value: `${sign(selectedEntry.realTotalPnl ?? 0)}₹${fmt(Math.abs(selectedEntry.realTotalPnl ?? 0))}`, color: (selectedEntry.realTotalPnl ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400" },
                    { label: "Best Trade", value: `+${selectedEntry.realBestPnlPct ?? 0}%`, color: "text-emerald-400" },
                    { label: "Worst Trade", value: `${selectedEntry.realWorstPnlPct ?? 0}%`, color: "text-rose-400" },
                    { label: "Target Hits", value: `${selectedEntry.realTargetHits}/${selectedEntry.realTrades}`, color: "text-amber-400" },
                  ].map(s => (
                    <div key={s.label} className="bg-muted/30 rounded-lg p-3">
                      <p className="text-xs text-muted-foreground mb-1">{s.label}</p>
                      <p className={`font-bold text-sm ${s.color}`}>{s.value}</p>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Sort controls + main chart */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex flex-wrap gap-1.5 items-center justify-between">
            <CardTitle className="text-sm">Ranked Comparison</CardTitle>
            <div className="flex flex-wrap gap-1">
              {sortButtons.map(b => (
                <button
                  key={b.key}
                  onClick={() => setSortBy(b.key)}
                  className={`px-2 py-0.5 text-xs rounded-md border transition-colors ${sortBy === b.key ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground hover:text-foreground"}`}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={barData} layout="vertical" margin={{ left: 8, right: 24 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" horizontal={false} />
              <XAxis type="number" tick={{ fontSize: 10, fill: "#94a3b8" }}
                tickFormatter={v => sortBy === "winRate" ? `${v}%` : sortBy === "simulatedReturn" ? `${v}%` : String(v)} />
              <YAxis dataKey="name" type="category" width={110} tick={{ fontSize: 10, fill: "#94a3b8" }} />
              <Tooltip
                contentStyle={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 8 }}
                formatter={(v: number) => {
                  if (sortBy === "winRate") return [`${v}%`, "Win Rate"];
                  if (sortBy === "simulatedReturn") return [`${sign(v)}${v}%`, "₹10L Return"];
                  if (sortBy === "avgReturn") return [`+${v}%`, "Avg Return"];
                  return [v, sortBy];
                }}
              />
              <Bar
                dataKey={sortBy === "winRate" ? "winRate" : sortBy === "avgReturn" ? "return" : sortBy === "sharpeRatio" ? "sharpe" : sortBy === "simulatedReturn" ? "return" : "ev"}
                fill="#14b8a6"
                radius={[0, 4, 4, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      {/* Full ranked table */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Full Rankings — All {entries.length} Setups</CardTitle>
          <CardDescription className="text-xs">Click a row to deep-dive into that strategy's DNA and equity curve.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? <Skeleton className="h-48 m-4" /> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">Rank</TableHead>
                  <TableHead>Strategy</TableHead>
                  <TableHead className="text-right">Win Rate</TableHead>
                  <TableHead className="text-right">Avg Return</TableHead>
                  <TableHead className="text-right">Avg Loss</TableHead>
                  <TableHead className="text-right">Exp. Value</TableHead>
                  <TableHead className="text-right">Sharpe</TableHead>
                  <TableHead className="text-right">₹10L Final</TableHead>
                  <TableHead className="text-right">Hold Days</TableHead>
                  <TableHead className="text-right">Live Signals</TableHead>
                  <TableHead className="w-24">Equity</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sorted.map(e => (
                  <TableRow
                    key={e.name}
                    className={`cursor-pointer transition-colors ${selected === e.name ? "bg-primary/10" : "hover:bg-muted/40"}`}
                    onClick={() => setSelected(selected === e.name ? null : e.name)}
                  >
                    <TableCell className="font-bold text-center">
                      {e.medal ?? <span className="text-muted-foreground text-xs">#{e.rank}</span>}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <div>
                          <div className="font-medium text-sm leading-tight">{e.name}</div>
                          <Badge variant="outline" className={`text-xs mt-0.5 ${e.direction === "BULLISH" ? "border-emerald-500/30 text-emerald-400" : "border-rose-500/30 text-rose-400"}`}>
                            {e.direction}
                          </Badge>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex flex-col items-end gap-0.5">
                        <span className="font-semibold text-sm text-emerald-400">{e.winRate}%</span>
                        <StatBar value={e.winRate} max={100} color="#10b981" />
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-mono text-sm text-emerald-400">+{e.avgReturn}%</TableCell>
                    <TableCell className="text-right font-mono text-sm text-rose-400">{e.avgLoss}%</TableCell>
                    <TableCell className="text-right">
                      <span className={`font-semibold text-sm ${e.expectedValue >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                        {sign(e.expectedValue)}{e.expectedValue}%
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex flex-col items-end gap-0.5">
                        <span className="font-semibold text-sm text-amber-400">{e.sharpeRatio}</span>
                        <StatBar value={e.sharpeRatio} max={2.5} color="#f59e0b" />
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className={`font-semibold text-sm ${e.simulatedReturn >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                        ₹{fmt(e.simulatedFinalCapital)}
                      </div>
                      <div className={`text-xs ${e.simulatedReturn >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                        {sign(e.simulatedReturn)}{e.simulatedReturn}%
                      </div>
                    </TableCell>
                    <TableCell className="text-right text-muted-foreground text-sm">{e.avgHoldingDays}d</TableCell>
                    <TableCell className="text-right">
                      {e.activeSignalCount > 0 ? (
                        <Badge className="text-xs bg-primary/20 text-primary border-primary/30">{e.activeSignalCount} live</Badge>
                      ) : (
                        <span className="text-muted-foreground text-xs">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <MiniSparkline data={e.equityCurve} positive={e.simulatedReturn >= 0} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
