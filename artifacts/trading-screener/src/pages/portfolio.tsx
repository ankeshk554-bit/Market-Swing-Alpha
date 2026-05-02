import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, ReferenceLine,
} from "recharts";
import {
  TrendingUp, TrendingDown, IndianRupee, Wallet, BarChart2,
  Trophy, RotateCcw, Zap, X, RefreshCw, Play,
} from "lucide-react";
import { toast } from "sonner";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

/* ── Types ───────────────────────────────────────────────── */
interface PortfolioSummary {
  totalValue: number; cash: number; investedValue: number;
  unrealisedPnl: number; realisedPnl: number; totalPnl: number;
  totalPnlPct: number; openPositionCount: number; closedPositionCount: number;
  winRate: number; startingCapital: number;
}
interface OpenPosition {
  id: number; symbol: string; name: string; sector: string;
  setupName: string; signalType: string; entryPrice: number;
  quantity: number; targetPrice: number; stopLoss: number;
  currentPrice: number; currentValue: number; unrealisedPnl: number;
  unrealisedPnlPct: number; enteredAt: string;
}
interface Settings {
  id: number; autoTrade: boolean; maxPositions: number;
  positionSizePct: number; startingCapital: number; currentCash: number;
}
interface SummaryData { settings: Settings; openPositions: OpenPosition[]; summary: PortfolioSummary }
interface Snapshot { id: number; totalValue: number; pnl: number; pnlPct: number; snapshotAt: string }
interface ClosedPosition {
  id: number; symbol: string; name: string; sector: string;
  setupName: string; signalType: string; entryPrice: number;
  exitPrice: number | null; quantity: number; pnl: number | null;
  pnlPct: number | null; status: string; exitReason: string | null;
  enteredAt: string; exitedAt: string | null;
}

/* ── Fetchers ─────────────────────────────────────────────── */
function useSummary() {
  return useQuery<SummaryData>({
    queryKey: ["portfolio-summary"],
    queryFn: async () => { const r = await fetch(`${BASE}/api/portfolio/summary`); if (!r.ok) throw new Error("Failed"); return r.json(); },
    refetchInterval: 30_000,
  });
}
function useEquityCurve() {
  return useQuery<{ snapshots: Snapshot[] }>({
    queryKey: ["portfolio-equity"],
    queryFn: async () => { const r = await fetch(`${BASE}/api/portfolio/equity-curve`); if (!r.ok) throw new Error("Failed"); return r.json(); },
    refetchInterval: 60_000,
  });
}
function useHistory() {
  return useQuery<{ closedPositions: ClosedPosition[] }>({
    queryKey: ["portfolio-history"],
    queryFn: async () => { const r = await fetch(`${BASE}/api/portfolio/history`); if (!r.ok) throw new Error("Failed"); return r.json(); },
  });
}

/* ── Helpers ──────────────────────────────────────────────── */
const fmt = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
const fmtDec = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sign = (n: number) => n >= 0 ? "+" : "";

function KpiCard({ icon: Icon, label, value, sub, color = "" }: { icon: React.ComponentType<{ className?: string }>; label: string; value: string; sub?: string; color?: string }) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs text-muted-foreground mb-1">{label}</p>
            <p className={`text-xl font-bold ${color}`}>{value}</p>
            {sub && <p className="text-xs text-muted-foreground mt-0.5">{sub}</p>}
          </div>
          <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
            <Icon className="h-3.5 w-3.5 text-primary" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

/* ── Main Component ───────────────────────────────────────── */
export default function Portfolio() {
  const qc = useQueryClient();
  const { data, isLoading } = useSummary();
  const { data: equity } = useEquityCurve();
  const { data: history } = useHistory();
  const [tab, setTab] = useState<"positions" | "history">("positions");

  const s = data?.summary;
  const settings = data?.settings;

  /* mutations */
  const resetMut = useMutation({
    mutationFn: async () => { const r = await fetch(`${BASE}/api/portfolio/reset`, { method: "POST" }); if (!r.ok) throw new Error(); return r.json(); },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["portfolio-summary"] }); qc.invalidateQueries({ queryKey: ["portfolio-equity"] }); qc.invalidateQueries({ queryKey: ["portfolio-history"] }); toast.success("Portfolio reset to ₹10,00,000"); },
    onError: () => toast.error("Reset failed"),
  });

  const simulateMut = useMutation({
    mutationFn: async () => { const r = await fetch(`${BASE}/api/portfolio/simulate`, { method: "POST" }); if (!r.ok) throw new Error(); return r.json(); },
    onSuccess: (d) => { qc.invalidateQueries({ queryKey: ["portfolio-summary"] }); qc.invalidateQueries({ queryKey: ["portfolio-equity"] }); qc.invalidateQueries({ queryKey: ["portfolio-history"] }); toast.success(`Simulation complete — ${d.summary?.openPositionCount ?? 0} positions open`); },
    onError: () => toast.error("Simulation failed"),
  });

  const toggleAutoMut = useMutation({
    mutationFn: async (autoTrade: boolean) => { const r = await fetch(`${BASE}/api/portfolio/settings`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ autoTrade }) }); if (!r.ok) throw new Error(); return r.json(); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["portfolio-summary"] }),
  });

  const closeMut = useMutation({
    mutationFn: async (id: number) => { const r = await fetch(`${BASE}/api/portfolio/positions/${id}/close`, { method: "POST" }); if (!r.ok) throw new Error(); return r.json(); },
    onSuccess: (d) => { qc.invalidateQueries({ queryKey: ["portfolio-summary"] }); qc.invalidateQueries({ queryKey: ["portfolio-history"] }); toast.success(`Position closed — ${d.pnl >= 0 ? "+" : ""}₹${Math.abs(Math.round(d.pnl)).toLocaleString()}`); },
    onError: () => toast.error("Close failed"),
  });

  /* equity chart data */
  const chartData = equity?.snapshots.map(snap => ({
    time: new Date(snap.snapshotAt).toLocaleDateString("en-IN", { month: "short", day: "numeric" }),
    value: snap.totalValue,
    pnl: snap.pnl,
  })) ?? [];

  const startVal = settings?.startingCapital ?? 1_000_000;
  const isPositive = (s?.totalPnl ?? 0) >= 0;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Virtual Portfolio</h1>
          <p className="text-muted-foreground text-sm">₹10 lakh simulation — signals auto-enter &amp; exit positions</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {/* Auto-trade toggle */}
          <div className="flex items-center gap-2 bg-card border rounded-md px-3 py-2">
            <Zap className={`h-3.5 w-3.5 ${settings?.autoTrade ? "text-emerald-400" : "text-muted-foreground"}`} />
            <Label htmlFor="auto-trade" className="text-xs cursor-pointer">Auto-Trade</Label>
            <Switch
              id="auto-trade"
              checked={settings?.autoTrade ?? false}
              onCheckedChange={v => toggleAutoMut.mutate(v)}
            />
          </div>
          <Button variant="outline" size="sm" onClick={() => simulateMut.mutate()} disabled={simulateMut.isPending}>
            <Play className="h-3.5 w-3.5 mr-1" />
            {simulateMut.isPending ? "Running…" : "Run Cycle"}
          </Button>
          <Button variant="outline" size="sm" onClick={() => qc.invalidateQueries({ queryKey: ["portfolio-summary"] })}>
            <RefreshCw className="h-3.5 w-3.5 mr-1" /> Refresh
          </Button>
          <Button variant="destructive" size="sm" onClick={() => { if (confirm("Reset portfolio to ₹10 lakh? All positions and history will be cleared.")) resetMut.mutate(); }} disabled={resetMut.isPending}>
            <RotateCcw className="h-3.5 w-3.5 mr-1" /> Reset
          </Button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-2">
        {isLoading ? [...Array(8)].map((_, i) => <Skeleton key={i} className="h-20" />) : (
          <>
            <KpiCard icon={IndianRupee} label="Portfolio Value"  value={`₹${fmt(s!.totalValue)}`}    color="text-primary" />
            <KpiCard icon={Wallet}      label="Available Cash"   value={`₹${fmt(s!.cash)}`} />
            <KpiCard icon={BarChart2}   label="Invested"         value={`₹${fmt(s!.investedValue)}`} />
            <KpiCard icon={isPositive ? TrendingUp : TrendingDown} label="Total P&L"
              value={`${sign(s!.totalPnl)}₹${fmt(Math.abs(s!.totalPnl))}`}
              sub={`${sign(s!.totalPnlPct)}${s!.totalPnlPct.toFixed(2)}%`}
              color={isPositive ? "text-emerald-400" : "text-rose-400"} />
            <KpiCard icon={TrendingUp}  label="Unrealised P&L"
              value={`${sign(s!.unrealisedPnl)}₹${fmt(Math.abs(s!.unrealisedPnl))}`}
              color={(s!.unrealisedPnl ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400"} />
            <KpiCard icon={TrendingDown}label="Realised P&L"
              value={`${sign(s!.realisedPnl)}₹${fmt(Math.abs(s!.realisedPnl))}`}
              color={(s!.realisedPnl ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400"} />
            <KpiCard icon={Trophy}      label="Win Rate"         value={`${s!.winRate.toFixed(1)}%`} color="text-amber-400" sub={`${s!.closedPositionCount} closed`} />
            <KpiCard icon={BarChart2}   label="Open Positions"   value={`${s!.openPositionCount}/${settings?.maxPositions ?? 8}`} />
          </>
        )}
      </div>

      {/* Equity Curve */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            Portfolio Equity Curve
            {s && (
              <span className={`text-xs font-normal ${isPositive ? "text-emerald-400" : "text-rose-400"}`}>
                {sign(s.totalPnlPct)}{s.totalPnlPct.toFixed(2)}% from ₹10L
              </span>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {chartData.length < 2 ? (
            <div className="h-48 flex items-center justify-center text-muted-foreground text-sm flex-col gap-2">
              <BarChart2 className="h-8 w-8 text-muted-foreground/40" />
              <p>Equity curve builds as trades are executed.</p>
              <p className="text-xs">Click <strong>Run Cycle</strong> to simulate a market cycle now.</p>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={200}>
              <AreaChart data={chartData} margin={{ left: 0, right: 16 }}>
                <defs>
                  <linearGradient id="portfolioGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#14b8a6" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#14b8a6" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="time" tick={{ fontSize: 10, fill: "#94a3b8" }} />
                <YAxis tick={{ fontSize: 10, fill: "#94a3b8" }} tickFormatter={v => `₹${(v / 1000).toFixed(0)}K`} domain={["auto", "auto"]} />
                <Tooltip
                  contentStyle={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 8 }}
                  formatter={(v: number) => [`₹${fmt(v)}`, "Portfolio Value"]}
                />
                <ReferenceLine y={startVal} stroke="#64748b" strokeDasharray="4 4" />
                <Area dataKey="value" stroke="#14b8a6" strokeWidth={2} fill="url(#portfolioGrad)" dot={false} />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </CardContent>
      </Card>

      {/* Tabs */}
      <div className="flex gap-2 border-b border-border">
        {(["positions", "history"] as const).map(t => (
          <button key={t} onClick={() => setTab(t)}
            className={`pb-2 px-1 text-sm font-medium capitalize border-b-2 transition-colors ${tab === t ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
            {t === "positions" ? `Open Positions (${s?.openPositionCount ?? 0})` : `Trade History (${s?.closedPositionCount ?? 0})`}
          </button>
        ))}
      </div>

      {/* Open Positions */}
      {tab === "positions" && (
        <Card>
          <CardContent className="p-0">
            {isLoading ? <Skeleton className="h-40 m-4" /> :
             !data?.openPositions.length ? (
              <div className="py-12 text-center text-muted-foreground text-sm flex flex-col items-center gap-2">
                <Wallet className="h-8 w-8 text-muted-foreground/40" />
                <p>No open positions. {settings?.autoTrade ? "Auto-trade will enter on next new signal during market hours." : "Enable Auto-Trade or click Run Cycle to simulate."}</p>
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Stock</TableHead>
                    <TableHead>Setup</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Entry</TableHead>
                    <TableHead className="text-right">LTP</TableHead>
                    <TableHead className="text-right">P&L</TableHead>
                    <TableHead className="text-right">Target</TableHead>
                    <TableHead className="text-right">Stop</TableHead>
                    <TableHead className="text-right">Value</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.openPositions.map(pos => (
                    <TableRow key={pos.id} className={pos.unrealisedPnl >= 0 ? "hover:bg-emerald-950/20" : "hover:bg-rose-950/20"}>
                      <TableCell>
                        <div className="font-medium text-sm">{pos.symbol}</div>
                        <div className="text-xs text-muted-foreground">{pos.sector}</div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground max-w-28 truncate">{pos.setupName}</TableCell>
                      <TableCell className="text-right font-mono text-sm">{pos.quantity}</TableCell>
                      <TableCell className="text-right font-mono text-sm">₹{fmtDec(pos.entryPrice)}</TableCell>
                      <TableCell className="text-right font-mono text-sm">₹{fmtDec(pos.currentPrice)}</TableCell>
                      <TableCell className="text-right">
                        <div className={`font-mono font-semibold text-sm ${pos.unrealisedPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                          {sign(pos.unrealisedPnl)}₹{fmt(Math.abs(pos.unrealisedPnl))}
                        </div>
                        <div className={`text-xs ${pos.unrealisedPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                          {sign(pos.unrealisedPnlPct)}{pos.unrealisedPnlPct.toFixed(2)}%
                        </div>
                      </TableCell>
                      <TableCell className="text-right text-emerald-400 font-mono text-xs">₹{fmtDec(pos.targetPrice)}</TableCell>
                      <TableCell className="text-right text-rose-400 font-mono text-xs">₹{fmtDec(pos.stopLoss)}</TableCell>
                      <TableCell className="text-right font-mono text-sm text-muted-foreground">₹{fmt(pos.currentValue)}</TableCell>
                      <TableCell>
                        <Button variant="ghost" size="icon" className="h-7 w-7" title="Close position"
                          onClick={() => { if (confirm(`Close ${pos.symbol} at ₹${fmtDec(pos.currentPrice)}?`)) closeMut.mutate(pos.id); }}>
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {/* Trade History */}
      {tab === "history" && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Closed Positions</CardTitle>
            <CardDescription className="text-xs">All completed trades with entry/exit prices and realised P&L.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {!history?.closedPositions.length ? (
              <div className="py-12 text-center text-muted-foreground text-sm">No closed positions yet.</div>
            ) : (
              <div className="max-h-[480px] overflow-y-auto">
                <Table>
                  <TableHeader className="sticky top-0 bg-card">
                    <TableRow>
                      <TableHead>Stock</TableHead>
                      <TableHead>Setup</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Qty</TableHead>
                      <TableHead className="text-right">Entry</TableHead>
                      <TableHead className="text-right">Exit</TableHead>
                      <TableHead className="text-right">P&L</TableHead>
                      <TableHead>Reason</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {history.closedPositions.map(pos => {
                      const win = (pos.pnl ?? 0) >= 0;
                      return (
                        <TableRow key={pos.id} className={win ? "hover:bg-emerald-950/20" : "hover:bg-rose-950/20"}>
                          <TableCell>
                            <div className="font-medium text-sm">{pos.symbol}</div>
                            <div className="text-xs text-muted-foreground">{pos.sector}</div>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground max-w-28 truncate">{pos.setupName}</TableCell>
                          <TableCell>
                            <Badge variant="outline" className={`text-xs ${pos.status === "TARGET_HIT" ? "border-emerald-500/40 text-emerald-400" : pos.status === "STOPPED" ? "border-rose-500/40 text-rose-400" : "border-border text-muted-foreground"}`}>
                              {pos.status === "TARGET_HIT" ? "🎯 Target" : pos.status === "STOPPED" ? "🛑 Stopped" : "Closed"}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right font-mono text-sm">{pos.quantity}</TableCell>
                          <TableCell className="text-right font-mono text-sm">₹{fmtDec(pos.entryPrice)}</TableCell>
                          <TableCell className="text-right font-mono text-sm">{pos.exitPrice ? `₹${fmtDec(pos.exitPrice)}` : "—"}</TableCell>
                          <TableCell className="text-right">
                            <div className={`font-mono font-semibold text-sm ${win ? "text-emerald-400" : "text-rose-400"}`}>
                              {sign(pos.pnl ?? 0)}₹{fmt(Math.abs(pos.pnl ?? 0))}
                            </div>
                            {pos.pnlPct != null && (
                              <div className={`text-xs ${win ? "text-emerald-400" : "text-rose-400"}`}>
                                {sign(pos.pnlPct)}{pos.pnlPct.toFixed(2)}%
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">{pos.exitReason ?? "—"}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
