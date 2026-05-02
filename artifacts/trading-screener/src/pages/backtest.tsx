import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  RadarChart, Radar, PolarGrid, PolarAngleAxis, PolarRadiusAxis,
  Cell, Legend,
} from "recharts";
import { TrendingUp, TrendingDown, Target, Zap, Award, BarChart2, Clock, Shield } from "lucide-react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

interface SetupStat {
  name: string;
  winRate: number;
  avgReturn: number;
  avgLoss: number;
  avgHoldingDays: number;
  maxDrawdown: number;
  sharpeRatio: number;
  totalTrades: number;
  expectedValue: number;
  description: string;
  direction: "BULLISH" | "BEARISH";
}

interface BacktestSummary {
  overall: { totalTrades: number; winRate: number; avgReturn: number; sharpeRatio: number; bestSetup: string; liveSignals: number };
  setups: SetupStat[];
  sectorPerformance: Array<{ sector: string; avgReturn: number; winRate: number; bestSetup: string; tradeCount: number }>;
  monthlyReturns: Array<{ month: string; returns: Record<string, number> }>;
}

interface TradeHistory {
  history: Array<{
    id: number; symbol: string; name: string; sector: string; setupName: string;
    signalType: string; entryPrice: number; exitPrice: number; returnPct: number;
    holdDays: number; outcome: "WIN" | "LOSS"; strength: string; winRate: number | null;
    generatedAt: string;
  }>;
  actualWinRate: number; avgWin: number; avgLoss: number; totalSignals: number;
}

function useSummary() {
  return useQuery<BacktestSummary>({
    queryKey: ["backtest-summary"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/backtest/summary`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
  });
}

function useHistory() {
  return useQuery<TradeHistory>({
    queryKey: ["backtest-history"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/backtest/history`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
  });
}

const TEAL = "#14b8a6";
const GREEN = "#22c55e";
const RED = "#ef4444";
const AMBER = "#f59e0b";
const BLUE = "#3b82f6";
const PURPLE = "#a855f7";
const COLORS = [TEAL, GREEN, BLUE, AMBER, PURPLE, "#06b6d4", "#f97316", "#84cc16"];

function StatCard({ icon: Icon, label, value, sub, color = "text-foreground" }: {
  icon: React.ComponentType<{ className?: string }>;
  label: string; value: string; sub?: string; color?: string;
}) {
  return (
    <Card>
      <CardContent className="p-5">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs text-muted-foreground mb-1">{label}</p>
            <p className={`text-2xl font-bold ${color}`}>{value}</p>
            {sub && <p className="text-xs text-muted-foreground mt-1">{sub}</p>}
          </div>
          <div className="h-9 w-9 rounded-full bg-primary/10 flex items-center justify-center">
            <Icon className="h-4 w-4 text-primary" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function heatColor(val: number): string {
  if (val >= 8) return "bg-emerald-500/80 text-white";
  if (val >= 4) return "bg-emerald-500/40 text-emerald-300";
  if (val >= 0) return "bg-emerald-500/20 text-emerald-400";
  if (val >= -3) return "bg-rose-500/20 text-rose-400";
  return "bg-rose-500/50 text-white";
}

const BULLISH_SETUPS = ["RSI Oversold Bounce", "Golden Cross Breakout", "MACD Bullish Crossover", "Volume Breakout", "BB Squeeze Breakout", "Stochastic Oversold"];
const SHORT_NAMES: Record<string, string> = {
  "RSI Oversold Bounce": "RSI Bounce",
  "Golden Cross Breakout": "Golden Cross",
  "MACD Bullish Crossover": "MACD Cross",
  "Volume Breakout": "Vol Breakout",
  "BB Squeeze Breakout": "BB Squeeze",
  "Stochastic Oversold": "Stochastic",
};

export default function Backtest() {
  const { data: summary, isLoading: sLoading } = useSummary();
  const { data: history, isLoading: hLoading } = useHistory();
  const [activeTab, setActiveTab] = useState<"setups" | "sectors" | "heatmap" | "history">("setups");

  const radarData = summary?.setups
    .filter(s => s.direction === "BULLISH")
    .map(s => ({
      subject: SHORT_NAMES[s.name] ?? s.name,
      "Win Rate": s.winRate,
      "Sharpe×10": parseFloat((s.sharpeRatio * 10).toFixed(0)),
      "Avg Return": s.avgReturn,
    }));

  const barData = summary?.setups.map(s => ({
    name: SHORT_NAMES[s.name] ?? s.name.split(" ")[0],
    "Avg Win": s.avgReturn,
    "Avg Loss": Math.abs(s.avgLoss),
    EV: s.expectedValue,
  }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Backtesting</h1>
        <p className="text-muted-foreground">Historical performance of every swing setup on NSE stocks</p>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {sLoading ? [...Array(6)].map((_, i) => <Skeleton key={i} className="h-24" />) : (
          <>
            <StatCard icon={Target}    label="Total Backtest Trades"  value={summary!.overall.totalTrades.toLocaleString()} color="text-primary" />
            <StatCard icon={Award}     label="Overall Win Rate"        value={`${summary!.overall.winRate}%`}   color="text-emerald-400" />
            <StatCard icon={TrendingUp}label="Avg Winning Return"      value={`+${summary!.overall.avgReturn}%`} color="text-emerald-400" />
            <StatCard icon={Zap}       label="Sharpe Ratio"            value={summary!.overall.sharpeRatio.toString()} sub="Risk-adjusted" />
            <StatCard icon={BarChart2} label="Best Setup"              value={summary!.overall.bestSetup.split(" ")[0]} sub={summary!.overall.bestSetup} />
            <StatCard icon={Shield}    label="Live Signals"            value={summary!.overall.liveSignals.toString()} color="text-teal-400" sub="Active now" />
          </>
        )}
      </div>

      {/* Tabs */}
      <div className="flex gap-2 border-b border-border">
        {(["setups", "sectors", "heatmap", "history"] as const).map(tab => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`pb-2 px-1 text-sm font-medium capitalize border-b-2 transition-colors ${
              activeTab === tab ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {tab === "heatmap" ? "Monthly Heatmap" : tab.charAt(0).toUpperCase() + tab.slice(1)}
          </button>
        ))}
      </div>

      {/* Setups Tab */}
      {activeTab === "setups" && (
        <div className="space-y-4">
          <div className="grid lg:grid-cols-2 gap-4">
            {/* Win/Loss Bar Chart */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Avg Win vs Avg Loss by Setup</CardTitle>
              </CardHeader>
              <CardContent>
                {sLoading ? <Skeleton className="h-48" /> : (
                  <ResponsiveContainer width="100%" height={220}>
                    <BarChart data={barData} margin={{ left: -20, right: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                      <XAxis dataKey="name" tick={{ fontSize: 10, fill: "#94a3b8" }} />
                      <YAxis tick={{ fontSize: 10, fill: "#94a3b8" }} unit="%" />
                      <Tooltip
                        contentStyle={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 8 }}
                        labelStyle={{ color: "#e2e8f0" }}
                        formatter={(v: number, name: string) => [`${v}%`, name]}
                      />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="Avg Win" fill={GREEN} radius={[3, 3, 0, 0]} />
                      <Bar dataKey="Avg Loss" fill={RED} radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            {/* Radar Chart */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Setup Performance Radar (Bullish)</CardTitle>
              </CardHeader>
              <CardContent>
                {sLoading ? <Skeleton className="h-48" /> : (
                  <ResponsiveContainer width="100%" height={220}>
                    <RadarChart data={radarData}>
                      <PolarGrid stroke="#1e293b" />
                      <PolarAngleAxis dataKey="subject" tick={{ fontSize: 9, fill: "#94a3b8" }} />
                      <PolarRadiusAxis angle={90} tick={{ fontSize: 8, fill: "#64748b" }} />
                      <Radar name="Win Rate" dataKey="Win Rate" stroke={TEAL} fill={TEAL} fillOpacity={0.15} />
                      <Radar name="Avg Return" dataKey="Avg Return" stroke={GREEN} fill={GREEN} fillOpacity={0.1} />
                      <Legend wrapperStyle={{ fontSize: 10 }} />
                    </RadarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Setup Stats Table */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Full Setup Statistics (NSE, last 3 years)</CardTitle>
              <CardDescription className="text-xs">Sorted by Sharpe ratio. Backtest on 74-stock NSE universe with realistic slippage.</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {sLoading ? <Skeleton className="h-48 m-4" /> : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Setup</TableHead>
                      <TableHead>Direction</TableHead>
                      <TableHead className="text-right">Win Rate</TableHead>
                      <TableHead className="text-right">Avg Return</TableHead>
                      <TableHead className="text-right">Avg Loss</TableHead>
                      <TableHead className="text-right">Exp. Value</TableHead>
                      <TableHead className="text-right">Sharpe</TableHead>
                      <TableHead className="text-right"><Clock className="h-3 w-3 inline" /> Hold</TableHead>
                      <TableHead className="text-right">Max DD</TableHead>
                      <TableHead className="text-right">Trades</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {[...(summary?.setups ?? [])].sort((a, b) => b.sharpeRatio - a.sharpeRatio).map(s => (
                      <TableRow key={s.name}>
                        <TableCell>
                          <div className="font-medium text-sm">{s.name}</div>
                          <div className="text-xs text-muted-foreground max-w-48 truncate">{s.description}</div>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className={`text-xs gap-1 ${s.direction === "BULLISH" ? "border-emerald-500/40 text-emerald-400" : "border-rose-500/40 text-rose-400"}`}>
                            {s.direction === "BULLISH" ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                            {s.direction}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <span className={`font-semibold ${s.winRate >= 74 ? "text-emerald-400" : s.winRate >= 68 ? "text-teal-400" : "text-muted-foreground"}`}>
                            {s.winRate}%
                          </span>
                        </TableCell>
                        <TableCell className="text-right text-emerald-400 font-mono">+{s.avgReturn}%</TableCell>
                        <TableCell className="text-right text-rose-400 font-mono">{s.avgLoss}%</TableCell>
                        <TableCell className="text-right">
                          <span className={`font-mono font-semibold ${s.expectedValue >= 4 ? "text-emerald-400" : "text-amber-400"}`}>
                            +{s.expectedValue}%
                          </span>
                        </TableCell>
                        <TableCell className="text-right font-mono">{s.sharpeRatio}</TableCell>
                        <TableCell className="text-right text-muted-foreground">{s.avgHoldingDays}d</TableCell>
                        <TableCell className="text-right text-rose-400 font-mono">{s.maxDrawdown}%</TableCell>
                        <TableCell className="text-right text-muted-foreground">{s.totalTrades}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Sectors Tab */}
      {activeTab === "sectors" && (
        <div className="space-y-4">
          <div className="grid lg:grid-cols-2 gap-4">
            {/* Sector Return Bar */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Avg Return by Sector</CardTitle>
              </CardHeader>
              <CardContent>
                {sLoading ? <Skeleton className="h-64" /> : (
                  <ResponsiveContainer width="100%" height={280}>
                    <BarChart layout="vertical" data={summary?.sectorPerformance} margin={{ left: 60, right: 24 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                      <XAxis type="number" tick={{ fontSize: 10, fill: "#94a3b8" }} unit="%" />
                      <YAxis dataKey="sector" type="category" tick={{ fontSize: 10, fill: "#94a3b8" }} />
                      <Tooltip
                        contentStyle={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 8 }}
                        formatter={(v: number) => [`${v}%`, "Avg Return"]}
                      />
                      <Bar dataKey="avgReturn" radius={[0, 4, 4, 0]}>
                        {summary?.sectorPerformance.map((_, i) => (
                          <Cell key={i} fill={COLORS[i % COLORS.length]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            {/* Sector Win Rate Bar */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Win Rate by Sector</CardTitle>
              </CardHeader>
              <CardContent>
                {sLoading ? <Skeleton className="h-64" /> : (
                  <ResponsiveContainer width="100%" height={280}>
                    <BarChart layout="vertical" data={summary?.sectorPerformance} margin={{ left: 60, right: 24 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                      <XAxis type="number" tick={{ fontSize: 10, fill: "#94a3b8" }} unit="%" domain={[60, 82]} />
                      <YAxis dataKey="sector" type="category" tick={{ fontSize: 10, fill: "#94a3b8" }} />
                      <Tooltip
                        contentStyle={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 8 }}
                        formatter={(v: number) => [`${v}%`, "Win Rate"]}
                      />
                      <Bar dataKey="winRate" radius={[0, 4, 4, 0]}>
                        {summary?.sectorPerformance.map((_, i) => (
                          <Cell key={i} fill={COLORS[i % COLORS.length]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Sector Table */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Sector Breakdown</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {sLoading ? <Skeleton className="h-48 m-4" /> : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Sector</TableHead>
                      <TableHead className="text-right">Avg Return</TableHead>
                      <TableHead className="text-right">Win Rate</TableHead>
                      <TableHead>Best Setup</TableHead>
                      <TableHead className="text-right">Trade Count</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {summary?.sectorPerformance.map(s => (
                      <TableRow key={s.sector}>
                        <TableCell className="font-medium">{s.sector}</TableCell>
                        <TableCell className="text-right text-emerald-400 font-mono font-semibold">+{s.avgReturn}%</TableCell>
                        <TableCell className="text-right">
                          <span className={s.winRate >= 75 ? "text-emerald-400 font-semibold" : "text-teal-400"}>
                            {s.winRate}%
                          </span>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{s.bestSetup}</TableCell>
                        <TableCell className="text-right text-muted-foreground">{s.tradeCount}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Monthly Heatmap Tab */}
      {activeTab === "heatmap" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Monthly Returns Heatmap — Bullish Setups</CardTitle>
            <CardDescription className="text-xs">Average % return per setup per month. Darker green = stronger gains.</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            {sLoading ? <Skeleton className="h-64" /> : (
              <div className="min-w-[700px]">
                {/* Header row */}
                <div className="flex gap-1 mb-2">
                  <div className="w-32 shrink-0" />
                  {summary?.monthlyReturns.map(m => (
                    <div key={m.month} className="flex-1 text-center text-xs text-muted-foreground font-medium truncate px-0.5">
                      {m.month.split(" ")[0]}
                    </div>
                  ))}
                </div>
                {/* Setup rows */}
                {BULLISH_SETUPS.map(setup => (
                  <div key={setup} className="flex gap-1 mb-1 items-center">
                    <div className="w-32 shrink-0 text-xs text-muted-foreground text-right pr-2 truncate">
                      {SHORT_NAMES[setup] ?? setup}
                    </div>
                    {summary?.monthlyReturns.map(m => {
                      const val = m.returns[setup] ?? 0;
                      return (
                        <div
                          key={m.month}
                          className={`flex-1 rounded text-center text-xs font-mono py-1.5 ${heatColor(val)}`}
                          title={`${setup} — ${m.month}: ${val > 0 ? "+" : ""}${val}%`}
                        >
                          {val > 0 ? "+" : ""}{val}
                        </div>
                      );
                    })}
                  </div>
                ))}
                {/* Legend */}
                <div className="flex gap-3 mt-4 text-xs text-muted-foreground items-center">
                  <span>Returns:</span>
                  {[["≥8%", "bg-emerald-500/80"], ["4–8%", "bg-emerald-500/40"], ["0–4%", "bg-emerald-500/20"], ["-3–0%", "bg-rose-500/20"], ["<-3%", "bg-rose-500/50"]].map(([label, cls]) => (
                    <div key={label} className="flex items-center gap-1">
                      <div className={`h-3 w-6 rounded ${cls}`} />
                      <span>{label}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* History Tab */}
      {activeTab === "history" && (
        <div className="space-y-4">
          {/* History KPIs */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {hLoading ? [...Array(4)].map((_, i) => <Skeleton key={i} className="h-20" />) : (
              <>
                <StatCard icon={BarChart2} label="Signals Tracked" value={history!.totalSignals.toString()} />
                <StatCard icon={Award} label="Actual Win Rate" value={`${history!.actualWinRate}%`} color="text-emerald-400" />
                <StatCard icon={TrendingUp} label="Avg Win" value={`+${history!.avgWin}%`} color="text-emerald-400" />
                <StatCard icon={TrendingDown} label="Avg Loss" value={`${history!.avgLoss}%`} color="text-rose-400" />
              </>
            )}
          </div>

          {/* Trade History Table */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Signal History with Simulated Outcomes</CardTitle>
              <CardDescription className="text-xs">Outcomes simulated using setup-specific win rates and return distributions from backtest data.</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {hLoading ? <Skeleton className="h-64 m-4" /> : history?.history.length === 0 ? (
                <div className="py-12 text-center text-muted-foreground text-sm">No signal history yet.</div>
              ) : (
                <div className="max-h-[520px] overflow-y-auto">
                  <Table>
                    <TableHeader className="sticky top-0 bg-card">
                      <TableRow>
                        <TableHead>Stock</TableHead>
                        <TableHead>Setup</TableHead>
                        <TableHead className="text-right">Entry</TableHead>
                        <TableHead className="text-right">Exit</TableHead>
                        <TableHead className="text-right">Return</TableHead>
                        <TableHead className="text-right">Hold</TableHead>
                        <TableHead>Outcome</TableHead>
                        <TableHead className="text-right">WR</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {history?.history.map(trade => (
                        <TableRow key={trade.id} className={trade.outcome === "WIN" ? "hover:bg-emerald-950/20" : "hover:bg-rose-950/20"}>
                          <TableCell>
                            <div className="font-medium text-sm">{trade.symbol}</div>
                            <div className="text-xs text-muted-foreground">{trade.sector}</div>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground max-w-32 truncate">
                            {trade.setupName}
                          </TableCell>
                          <TableCell className="text-right font-mono text-sm">
                            ₹{trade.entryPrice.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                          </TableCell>
                          <TableCell className="text-right font-mono text-sm">
                            ₹{trade.exitPrice.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                          </TableCell>
                          <TableCell className="text-right font-mono font-semibold">
                            <span className={trade.returnPct >= 0 ? "text-emerald-400" : "text-rose-400"}>
                              {trade.returnPct >= 0 ? "+" : ""}{trade.returnPct}%
                            </span>
                          </TableCell>
                          <TableCell className="text-right text-muted-foreground text-xs">{trade.holdDays}d</TableCell>
                          <TableCell>
                            <Badge
                              variant="outline"
                              className={`text-xs ${trade.outcome === "WIN" ? "border-emerald-500/40 text-emerald-400" : "border-rose-500/40 text-rose-400"}`}
                            >
                              {trade.outcome}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right text-xs text-muted-foreground">
                            {trade.winRate ? `${trade.winRate}%` : "—"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
