import React, { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import {
  Zap, Plus, Trash2, Play, CheckCircle2, XCircle, AlertTriangle,
  Clock, BarChart3, Activity, RefreshCw, Info, Timer, Cpu,
  Bell, BellOff, BellRing, TrendingUp, TrendingDown, Download,
  FlaskConical, ChevronDown, ChevronUp,
} from "lucide-react";
import { useNotificationPermission } from "@/hooks/use-notification-permission";
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  ReferenceLine, Cell, AreaChart, Area, ComposedChart, Line,
} from "recharts";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

// ─── Types ────────────────────────────────────────────────────────────────────

interface RuleConditions {
  minVwapScore?: number;
  requireAboveVwap?: boolean;
  requireMtfFull?: boolean;
  maxDistancePct?: number;
  requirePullback?: boolean;
  requireMarketRegimeBull?: boolean;
  requireBuyFlow?: boolean;
}

interface RuleAction {
  type: "BUY" | "SELL" | "ALERT_ONLY";
  quantity?: number;
  quantityMode?: "fixed" | "capital_pct";
  capitalPct?: number;
  priceType: "MKT" | "LMT";
  product: "C" | "M";
}

interface AutoTradeRule {
  id: number;
  name: string;
  symbol: string | null;
  conditions: RuleConditions;
  action: RuleAction;
  enabled: boolean;
  maxTradesPerDay: number;
  tradesTodayCount: number;
  stopLossPct: number | null;
  takeProfitPct: number | null;
  lastTriggeredAt: string | null;
  createdAt: string;
}

interface DailyPosition {
  symbol: string;
  buyOrders: number;
  sellOrders: number;
  totalBuyQty: number;
  totalSellQty: number;
  netQty: number;
  avgEntryPrice: number | null;
  avgExitPrice: number | null;
  currentPrice: number | null;
  investedAmount: number;
  currentValue: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
  realizedPnl: number;
  orders: Array<{ action: string; qty: number; price: number | null; orderId: string | null; time: string }>;
}

interface DailyPnl {
  date: string;
  totalOrders: number;
  buyOrders: number;
  sellOrders: number;
  totalInvested: number;
  currentValue: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
  realizedPnl: number;
  totalPnl: number;
  totalPnlPct: number;
  positions: DailyPosition[];
}

interface WeeklyPnlDay {
  date: string;
  label: string;
  isToday: boolean;
  totalPnl: number;
  realizedPnl: number;
  unrealizedPnl: number;
  orderCount: number;
  symbols: string[];
}

interface RulePerf {
  id: number;
  name: string;
  symbol: string | null;
  enabled: boolean;
  actionType: "BUY" | "SELL" | "ALERT_ONLY";
  totalTriggers: number;
  activeDays: number;
  winDays: number;
  lossDays: number;
  flatDays: number;
  winRate: number | null;
  totalRealizedPnl: number;
  avgPnlPerDay: number;
  bestDayPnl: number;
  worstDayPnl: number;
  symbols: string[];
  lastTriggeredAt: string | null;
}

interface SchedulerStatus {
  running: boolean;
  lastCheckAt: string | null;
  nextCheckAt: string | null;
  lastCheckResults: {
    rulesEvaluated: number;
    stocksScanned: number;
    triggersFired: number;
    skipped: number;
    matches: Array<{ rule: string; symbol: string; status: string }>;
  } | null;
}

interface AutoTradeLog {
  id: number;
  ruleId: number;
  ruleName: string;
  symbol: string;
  action: string;
  triggerReason: string;
  orderId: string | null;
  status: string;
  price: number | null;
  quantity: number | null;
  error: string | null;
  createdAt: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function timeAgo(iso: string) {
  const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

function statusColor(status: string) {
  switch (status) {
    case "ORDER_PLACED": return "text-emerald-400 bg-emerald-950/30 border-emerald-500/40";
    case "ALERT_SENT": return "text-blue-400 bg-blue-950/30 border-blue-500/40";
    case "TRIGGERED": return "text-amber-400 bg-amber-950/30 border-amber-500/40";
    case "FAILED": return "text-rose-400 bg-rose-950/30 border-rose-500/40";
    default: return "text-muted-foreground bg-muted/20 border-border";
  }
}

// ─── Formatters ───────────────────────────────────────────────────────────────

function fmt(n: number) {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(n);
}
function fmtPct(n: number) {
  return `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
}
function pnlColor(n: number) {
  return n > 0 ? "text-emerald-400" : n < 0 ? "text-rose-400" : "text-muted-foreground";
}

// ─── Weekly P&L Chart ─────────────────────────────────────────────────────────

interface WeeklyTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: WeeklyPnlDay }>;
}

function WeeklyTooltip({ active, payload }: WeeklyTooltipProps) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-lg border border-border/60 bg-background/95 shadow-lg p-3 text-xs min-w-[170px]">
      <p className="font-semibold text-sm mb-2">{d.isToday ? "Today" : d.label} <span className="text-muted-foreground font-normal">({d.date})</span></p>
      <div className="space-y-1">
        <div className="flex justify-between gap-4">
          <span className="text-muted-foreground">Total P&L</span>
          <span className={`font-bold ${d.totalPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
            {d.totalPnl >= 0 ? "+" : ""}₹{d.totalPnl.toFixed(2)}
          </span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-muted-foreground">Realized</span>
          <span className={d.realizedPnl >= 0 ? "text-emerald-400/80" : "text-rose-400/80"}>
            {d.realizedPnl >= 0 ? "+" : ""}₹{d.realizedPnl.toFixed(2)}
          </span>
        </div>
        {d.unrealizedPnl !== 0 && (
          <div className="flex justify-between gap-4">
            <span className="text-muted-foreground">Unrealized</span>
            <span className={d.unrealizedPnl >= 0 ? "text-emerald-400/80" : "text-rose-400/80"}>
              {d.unrealizedPnl >= 0 ? "+" : ""}₹{d.unrealizedPnl.toFixed(2)}
            </span>
          </div>
        )}
        <div className="flex justify-between gap-4 pt-1 border-t border-border/40">
          <span className="text-muted-foreground">Orders</span>
          <span>{d.orderCount}</span>
        </div>
        {d.symbols.length > 0 && (
          <div className="pt-1 text-muted-foreground">
            {d.symbols.join(", ")}
          </div>
        )}
      </div>
    </div>
  );
}

function WeeklyPnlChart({ days, isLoading }: { days: WeeklyPnlDay[] | undefined; isLoading: boolean }) {
  const hasData = days && days.some(d => d.orderCount > 0);
  const weekTotal = days ? days.reduce((s, d) => s + d.totalPnl, 0) : 0;
  const weekPositive = weekTotal >= 0;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            {weekPositive
              ? <TrendingUp className="h-4 w-4 text-emerald-400" />
              : <TrendingDown className="h-4 w-4 text-rose-400" />}
            <CardTitle className="text-base">5-Day P&L Trend</CardTitle>
            <span className="text-xs text-muted-foreground ml-1">Last 5 trading days</span>
          </div>
          {!isLoading && days && (
            <span className={`text-sm font-bold tabular-nums ${weekPositive ? "text-emerald-400" : "text-rose-400"}`}>
              {weekPositive ? "+" : ""}₹{weekTotal.toFixed(2)} week
            </span>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="h-36 flex items-center justify-center">
            <Skeleton className="h-28 w-full rounded-md" />
          </div>
        ) : !hasData ? (
          <div className="h-36 flex flex-col items-center justify-center gap-1 text-muted-foreground">
            <BarChart3 className="h-8 w-8 opacity-30" />
            <p className="text-xs">No auto-trade orders in the last 5 trading days</p>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={144}>
            <BarChart data={days} margin={{ top: 8, right: 4, left: 4, bottom: 0 }} barCategoryGap="30%">
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                axisLine={false}
                tickLine={false}
                tickFormatter={v => `₹${v >= 1000 ? `${(v/1000).toFixed(1)}k` : v}`}
                width={52}
              />
              <Tooltip content={<WeeklyTooltip />} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4, radius: 4 }} />
              <ReferenceLine y={0} stroke="hsl(var(--border))" strokeWidth={1} />
              <Bar dataKey="totalPnl" radius={[4, 4, 0, 0]} maxBarSize={56}>
                {(days ?? []).map((entry, i) => (
                  <Cell
                    key={i}
                    fill={
                      entry.orderCount === 0
                        ? "hsl(var(--muted))"
                        : entry.totalPnl >= 0
                          ? "#10b981"
                          : "#f43f5e"
                    }
                    opacity={entry.isToday ? 1 : entry.orderCount === 0 ? 0.3 : 0.75}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
        {days && days.length > 0 && (
          <div className="flex gap-3 mt-2 justify-center flex-wrap">
            {days.map((d, i) => (
              <div key={i} className="flex flex-col items-center gap-0.5">
                <span className={`text-[10px] tabular-nums font-medium ${d.orderCount === 0 ? "text-muted-foreground/50" : d.totalPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                  {d.orderCount === 0 ? "—" : `${d.totalPnl >= 0 ? "+" : ""}₹${Math.abs(d.totalPnl) >= 1000 ? `${(d.totalPnl/1000).toFixed(1)}k` : d.totalPnl.toFixed(0)}`}
                </span>
                <span className={`text-[10px] ${d.isToday ? "text-foreground font-semibold" : "text-muted-foreground"}`}>{d.label}</span>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ─── Rule Performance Table ───────────────────────────────────────────────────

function WinRateBadge({ rate }: { rate: number | null }) {
  if (rate === null) return <span className="text-muted-foreground text-xs">—</span>;
  const color = rate >= 60 ? "text-emerald-400" : rate >= 40 ? "text-amber-400" : "text-rose-400";
  return <span className={`font-bold tabular-nums text-sm ${color}`}>{rate}%</span>;
}

function PnlCell({ v, dash = false }: { v: number; dash?: boolean }) {
  if (dash && v === 0) return <span className="text-muted-foreground text-xs">—</span>;
  const color = v > 0 ? "text-emerald-400" : v < 0 ? "text-rose-400" : "text-muted-foreground";
  return (
    <span className={`tabular-nums text-xs font-medium ${color}`}>
      {v >= 0 ? "+" : ""}₹{Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : v.toFixed(0)}
    </span>
  );
}

function RulePerformanceTable({ rules, isLoading }: { rules: RulePerf[] | undefined; isLoading: boolean }) {
  const [expanded, setExpanded] = useState<number | null>(null);
  const hasRules = rules && rules.length > 0;
  const hasActivity = rules && rules.some(r => r.totalTriggers > 0);

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-primary" />
            <CardTitle className="text-base">Rule Performance</CardTitle>
            <span className="text-xs text-muted-foreground ml-1">Last 30 days</span>
          </div>
          {hasRules && (
            <Badge variant="outline" className="text-xs">{rules.length} rule{rules.length !== 1 ? "s" : ""}</Badge>
          )}
        </div>
        <CardDescription className="text-xs">
          Win rate, realized P&L, and trigger count per auto-trade rule
        </CardDescription>
      </CardHeader>
      <CardContent className="pt-0">
        {isLoading ? (
          <div className="space-y-2">
            {[1, 2, 3].map(i => <Skeleton key={i} className="h-12 w-full rounded-md" />)}
          </div>
        ) : !hasRules ? (
          <div className="flex flex-col items-center justify-center gap-2 py-10 text-muted-foreground">
            <Zap className="h-8 w-8 opacity-25" />
            <p className="text-xs">No rules yet — create your first rule to track performance</p>
          </div>
        ) : (
          <div className="rounded-md border border-border/50 overflow-hidden">
            {/* Header row */}
            <div className="grid grid-cols-[minmax(0,1fr)_64px_72px_80px_80px_80px] gap-x-3 px-3 py-2 text-[10px] text-muted-foreground font-medium uppercase tracking-wide bg-muted/20 border-b border-border/40">
              <span>Rule</span>
              <span className="text-right">Triggers</span>
              <span className="text-right">Win Rate</span>
              <span className="text-right">Avg/Day</span>
              <span className="text-right">Best Day</span>
              <span className="text-right">Total P&L</span>
            </div>
            {/* Rule rows */}
            {rules.map((rule, idx) => (
              <div key={rule.id} className={idx < rules.length - 1 ? "border-b border-border/30" : ""}>
                <button
                  onClick={() => setExpanded(expanded === rule.id ? null : rule.id)}
                  className="w-full grid grid-cols-[minmax(0,1fr)_64px_72px_80px_80px_80px] gap-x-3 px-3 py-2.5 text-left hover:bg-muted/20 transition-colors items-center"
                >
                  {/* Rule name + badges */}
                  <div className="flex items-center gap-2 min-w-0">
                    <div className={`h-2 w-2 rounded-full shrink-0 ${rule.enabled ? "bg-emerald-400" : "bg-muted-foreground/40"}`} />
                    <div className="min-w-0">
                      <p className="text-xs font-medium truncate">{rule.name}</p>
                      <p className="text-[10px] text-muted-foreground truncate">
                        {rule.symbol ?? "Any symbol"} · {rule.actionType}
                        {rule.totalTriggers === 0 && <span className="ml-1 italic">no triggers yet</span>}
                      </p>
                    </div>
                  </div>
                  {/* Triggers */}
                  <span className="text-right text-xs tabular-nums">{rule.totalTriggers}</span>
                  {/* Win rate */}
                  <div className="text-right"><WinRateBadge rate={rule.winRate} /></div>
                  {/* Avg P&L/day */}
                  <div className="text-right"><PnlCell v={rule.avgPnlPerDay} dash /></div>
                  {/* Best day */}
                  <div className="text-right"><PnlCell v={rule.bestDayPnl} dash /></div>
                  {/* Total P&L */}
                  <div className="text-right"><PnlCell v={rule.totalRealizedPnl} dash /></div>
                </button>

                {/* Expanded detail panel */}
                {expanded === rule.id && (
                  <div className="bg-muted/10 border-t border-border/30 px-4 py-3 grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <p className="text-[10px] text-muted-foreground mb-0.5">Active Days</p>
                      <p className="text-sm font-semibold">{rule.activeDays}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground mb-0.5">Win / Loss / Flat</p>
                      <p className="text-sm font-semibold">
                        <span className="text-emerald-400">{rule.winDays}W</span>
                        {" · "}
                        <span className="text-rose-400">{rule.lossDays}L</span>
                        {" · "}
                        <span className="text-muted-foreground">{rule.flatDays}F</span>
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground mb-0.5">Worst Day</p>
                      <PnlCell v={rule.worstDayPnl} dash />
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground mb-0.5">Symbols Traded</p>
                      <p className="text-xs text-muted-foreground">
                        {rule.symbols.length > 0 ? rule.symbols.join(", ") : "—"}
                      </p>
                    </div>
                    {rule.lastTriggeredAt && (
                      <div className="col-span-2 sm:col-span-4">
                        <p className="text-[10px] text-muted-foreground">
                          Last triggered: {new Date(rule.lastTriggeredAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST
                        </p>
                      </div>
                    )}
                    {!hasActivity && (
                      <div className="col-span-2 sm:col-span-4">
                        <p className="text-[10px] text-muted-foreground italic">
                          No orders placed by this rule in the last 30 days — P&L data will appear after the first trigger
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ─── Daily P&L Card ───────────────────────────────────────────────────────────

function DailyPnlCard({ data, isLoading, onRefresh }: {
  data: DailyPnl | undefined;
  isLoading: boolean;
  onRefresh: () => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);

  if (isLoading) {
    return (
      <Card>
        <CardContent className="p-4 space-y-3">
          <Skeleton className="h-6 w-40" />
          <div className="grid grid-cols-4 gap-3">
            {[1,2,3,4].map(i => <Skeleton key={i} className="h-14" />)}
          </div>
        </CardContent>
      </Card>
    );
  }

  const totalPnl = data?.totalPnl ?? 0;
  const totalPnlPct = data?.totalPnlPct ?? 0;
  const hasOrders = (data?.totalOrders ?? 0) > 0;

  return (
    <Card className={`border transition-colors ${totalPnl > 0 ? "border-emerald-500/20 bg-emerald-950/5" : totalPnl < 0 ? "border-rose-500/20 bg-rose-950/5" : "border-border"}`}>
      <CardContent className="p-4">
        {/* Header row */}
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-muted-foreground" />
            <span className="text-sm font-semibold">Today's Auto-Trade P&amp;L</span>
            {data?.date && (
              <span className="text-[10px] text-muted-foreground/60 font-mono">{data.date}</span>
            )}
          </div>
          <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={onRefresh}>
            <RefreshCw className="h-3 w-3" />
          </Button>
        </div>

        {/* Big P&L number */}
        <div className="flex items-end gap-3 mb-4">
          <div>
            <p className="text-[10px] text-muted-foreground/70 uppercase tracking-wide mb-0.5">Total P&amp;L</p>
            <p className={`text-3xl font-bold tabular-nums ${pnlColor(totalPnl)}`}>
              {totalPnl >= 0 ? "+" : ""}₹{fmt(Math.abs(totalPnl))}
            </p>
          </div>
          {hasOrders && (
            <p className={`text-sm font-semibold mb-1 ${pnlColor(totalPnlPct)}`}>
              {fmtPct(totalPnlPct)}
            </p>
          )}
        </div>

        {/* Stats grid */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
          {[
            { label: "Invested", value: hasOrders ? `₹${fmt(data!.totalInvested)}` : "—", sub: `${data?.buyOrders ?? 0} buy order${(data?.buyOrders ?? 0) !== 1 ? "s" : ""}` },
            { label: "Current Value", value: hasOrders ? `₹${fmt(data!.currentValue)}` : "—", sub: `${data?.positions.length ?? 0} position${(data?.positions.length ?? 0) !== 1 ? "s" : ""}` },
            { label: "Unrealized", value: hasOrders ? `₹${fmt(data!.unrealizedPnl)}` : "—", pnl: data?.unrealizedPnl ?? 0, sub: hasOrders ? fmtPct(data!.unrealizedPnlPct) : "" },
            { label: "Realized", value: hasOrders ? `₹${fmt(data!.realizedPnl)}` : "—", pnl: data?.realizedPnl ?? 0, sub: `${data?.sellOrders ?? 0} sell order${(data?.sellOrders ?? 0) !== 1 ? "s" : ""}` },
          ].map(s => (
            <div key={s.label} className="rounded-lg bg-muted/20 border border-border/40 p-2.5">
              <p className="text-[9px] text-muted-foreground/70 uppercase tracking-wide">{s.label}</p>
              <p className={`text-sm font-bold tabular-nums mt-0.5 ${s.pnl !== undefined ? pnlColor(s.pnl) : "text-foreground"}`}>{s.value}</p>
              {s.sub && <p className="text-[10px] text-muted-foreground/60 mt-0.5">{s.sub}</p>}
            </div>
          ))}
        </div>

        {/* Positions table */}
        {hasOrders && data!.positions.length > 0 ? (
          <div className="space-y-1.5">
            <p className="text-[10px] text-muted-foreground/70 uppercase tracking-wide font-medium mb-2">Positions</p>
            {data!.positions.map(pos => {
              const isOpen = expanded === pos.symbol;
              const netPnl = pos.unrealizedPnl + pos.realizedPnl;
              return (
                <div key={pos.symbol} className="rounded-lg border border-border/40 overflow-hidden">
                  <button
                    className="w-full flex items-center justify-between px-3 py-2 hover:bg-muted/20 transition-colors text-left"
                    onClick={() => setExpanded(isOpen ? null : pos.symbol)}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono text-xs font-semibold">{pos.symbol}</span>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {pos.netQty > 0 && (
                          <Badge className="text-[9px] px-1.5 py-0 bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                            LONG {pos.netQty}
                          </Badge>
                        )}
                        {pos.netQty === 0 && pos.totalBuyQty > 0 && (
                          <Badge className="text-[9px] px-1.5 py-0 bg-muted/30 text-muted-foreground border border-border">
                            FLAT
                          </Badge>
                        )}
                        {pos.netQty < 0 && (
                          <Badge className="text-[9px] px-1.5 py-0 bg-rose-500/15 text-rose-300 border border-rose-500/30">
                            SHORT {Math.abs(pos.netQty)}
                          </Badge>
                        )}
                        {pos.avgEntryPrice !== null && (
                          <span className="text-[10px] text-muted-foreground">avg ₹{fmt(pos.avgEntryPrice)}</span>
                        )}
                        {pos.currentPrice !== null && (
                          <span className="text-[10px] text-muted-foreground">→ ₹{fmt(pos.currentPrice)}</span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right">
                        <p className={`text-xs font-bold tabular-nums ${pnlColor(netPnl)}`}>
                          {netPnl >= 0 ? "+" : ""}₹{fmt(Math.abs(netPnl))}
                        </p>
                        {pos.unrealizedPnlPct !== 0 && (
                          <p className={`text-[9px] ${pnlColor(pos.unrealizedPnlPct)}`}>{fmtPct(pos.unrealizedPnlPct)}</p>
                        )}
                      </div>
                      <span className={`text-[10px] text-muted-foreground transition-transform ${isOpen ? "rotate-180" : ""}`}>▼</span>
                    </div>
                  </button>

                  {/* Expanded order detail */}
                  {isOpen && (
                    <div className="border-t border-border/30 px-3 py-2 bg-muted/10 space-y-1.5">
                      <p className="text-[9px] uppercase tracking-wide text-muted-foreground/60 mb-1">Order history today</p>
                      {pos.orders.map((o, i) => (
                        <div key={i} className="flex items-center gap-2 text-[10px]">
                          <span className={`font-bold ${o.action === "BUY" ? "text-emerald-400" : "text-rose-400"}`}>{o.action}</span>
                          <span className="text-muted-foreground">{o.qty} shares</span>
                          {o.price !== null && <span className="text-muted-foreground">@ ₹{fmt(o.price)}</span>}
                          {o.orderId && <span className="font-mono text-muted-foreground/50">#{o.orderId}</span>}
                          <span className="ml-auto text-muted-foreground/50">{timeAgo(o.time)}</span>
                        </div>
                      ))}
                      <div className="pt-1.5 border-t border-border/20 grid grid-cols-2 gap-x-4 gap-y-0.5">
                        {pos.unrealizedPnl !== 0 && (
                          <>
                            <span className="text-[9px] text-muted-foreground/60">Unrealized P&amp;L</span>
                            <span className={`text-[9px] font-semibold text-right ${pnlColor(pos.unrealizedPnl)}`}>{pos.unrealizedPnl >= 0 ? "+" : ""}₹{fmt(Math.abs(pos.unrealizedPnl))}</span>
                          </>
                        )}
                        {pos.realizedPnl !== 0 && (
                          <>
                            <span className="text-[9px] text-muted-foreground/60">Realized P&amp;L</span>
                            <span className={`text-[9px] font-semibold text-right ${pnlColor(pos.realizedPnl)}`}>{pos.realizedPnl >= 0 ? "+" : ""}₹{fmt(Math.abs(pos.realizedPnl))}</span>
                          </>
                        )}
                        <span className="text-[9px] text-muted-foreground/60">Invested</span>
                        <span className="text-[9px] text-right text-muted-foreground">₹{fmt(pos.investedAmount)}</span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : !hasOrders ? (
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground/60 py-2">
            <Activity className="h-3.5 w-3.5" />
            <span>No auto-trade orders placed today — positions will appear here once the scheduler fires.</span>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

// ─── Countdown hook ───────────────────────────────────────────────────────────

function useCountdown(targetIso: string | null): string {
  const [label, setLabel] = useState("");
  useEffect(() => {
    function update() {
      if (!targetIso) { setLabel("—"); return; }
      const diff = Math.max(0, Math.floor((new Date(targetIso).getTime() - Date.now()) / 1000));
      if (diff <= 0) { setLabel("now"); return; }
      const m = Math.floor(diff / 60);
      const s = diff % 60;
      setLabel(m > 0 ? `${m}m ${s}s` : `${s}s`);
    }
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [targetIso]);
  return label;
}

// ─── Scheduler Status Card ────────────────────────────────────────────────────

function SchedulerStatusCard({ status, onCheckNow, isChecking }: {
  status: SchedulerStatus | undefined;
  onCheckNow: () => void;
  isChecking: boolean;
}) {
  const countdown = useCountdown(status?.nextCheckAt ?? null);
  const results = status?.lastCheckResults;

  return (
    <Card className="border-blue-500/20 bg-blue-950/5">
      <CardContent className="p-4">
        <div className="flex items-center justify-between flex-wrap gap-3">
          {/* Left: status */}
          <div className="flex items-center gap-3">
            <div className={`h-2.5 w-2.5 rounded-full shrink-0 ${status?.running ? "bg-emerald-400 shadow-[0_0_6px_1px_rgba(52,211,153,0.6)] animate-pulse" : "bg-muted-foreground/40"}`} />
            <div>
              <div className="flex items-center gap-2">
                <Cpu className="h-3.5 w-3.5 text-blue-400" />
                <span className="text-xs font-semibold">Auto-Trade Scheduler</span>
                <Badge className={`text-[9px] px-1.5 py-0 border ${status?.running ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" : "bg-muted/30 text-muted-foreground border-border"}`}>
                  {status?.running ? "RUNNING" : "STOPPED"}
                </Badge>
              </div>
              <p className="text-[10px] text-muted-foreground mt-0.5">
                Checks every 5 min during market hours (9:15–15:30 IST)
              </p>
            </div>
          </div>

          {/* Center: timing */}
          <div className="flex items-center gap-5 text-center">
            <div>
              <p className="text-[9px] text-muted-foreground/70 uppercase tracking-wide">Last Check</p>
              <p className="text-xs font-mono text-foreground/80">
                {status?.lastCheckAt ? timeAgo(status.lastCheckAt) : "Never"}
              </p>
            </div>
            <div>
              <p className="text-[9px] text-muted-foreground/70 uppercase tracking-wide">Next Check</p>
              <p className="text-xs font-mono text-blue-300 flex items-center gap-1">
                <Timer className="h-3 w-3" />{countdown}
              </p>
            </div>
          </div>

          {/* Right: check now */}
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs border-blue-500/30 hover:bg-blue-950/30"
            onClick={onCheckNow}
            disabled={isChecking}
          >
            <RefreshCw className={`h-3 w-3 mr-1 ${isChecking ? "animate-spin" : ""}`} />
            {isChecking ? "Checking…" : "Check Now"}
          </Button>
        </div>

        {/* Last check results */}
        {results && (
          <div className="mt-3 pt-3 border-t border-border/30">
            <div className="flex items-center gap-4 flex-wrap">
              <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                <BarChart3 className="h-3 w-3" />
                <span>{results.rulesEvaluated} rules evaluated</span>
              </div>
              <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                <Activity className="h-3 w-3" />
                <span>{results.stocksScanned} stocks scanned</span>
              </div>
              <div className={`flex items-center gap-1.5 text-[10px] font-semibold ${results.triggersFired > 0 ? "text-emerald-400" : "text-muted-foreground"}`}>
                <Zap className="h-3 w-3" />
                <span>{results.triggersFired} triggered</span>
              </div>
              {results.skipped > 0 && (
                <div className="flex items-center gap-1.5 text-[10px] text-amber-400/70">
                  <Clock className="h-3 w-3" />
                  <span>{results.skipped} skipped (daily limit)</span>
                </div>
              )}
            </div>

            {results.matches.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {results.matches.map((m, i) => (
                  <span key={i} className={`text-[9px] border rounded px-1.5 py-0.5 font-mono ${
                    m.status === "ORDER_PLACED" ? "bg-emerald-950/30 border-emerald-500/30 text-emerald-300" :
                    m.status === "ALERT_SENT" ? "bg-blue-950/30 border-blue-500/30 text-blue-300" :
                    "bg-muted/30 border-border text-muted-foreground"
                  }`}>
                    {m.symbol} · {m.rule} · {m.status.replace("_", " ")}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ─── Rule Card ────────────────────────────────────────────────────────────────

function RuleCard({ rule, onToggle, onDelete, onTrigger }: {
  rule: AutoTradeRule;
  onToggle: (id: number, enabled: boolean) => void;
  onDelete: (id: number) => void;
  onTrigger: (id: number) => void;
}) {
  const [triggerSymbol, setTriggerSymbol] = useState(rule.symbol ?? "");
  const [showTriggerInput, setShowTriggerInput] = useState(false);
  const cond = rule.conditions;
  const act = rule.action;

  const conditionTags = [
    cond.minVwapScore !== undefined && `Score ≥ ${cond.minVwapScore}`,
    cond.requireAboveVwap && "Above VWAP",
    cond.requireMtfFull && "MTF FULL",
    cond.requirePullback && "Pullback",
    cond.requireMarketRegimeBull && "Bull Regime",
    cond.requireBuyFlow && "Buy Flow",
    cond.maxDistancePct !== undefined && `<${cond.maxDistancePct}% from VWAP`,
  ].filter(Boolean) as string[];

  return (
    <Card className={`border transition-colors ${rule.enabled ? "border-emerald-500/20 bg-emerald-950/5" : "border-border opacity-70"}`}>
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-sm">{rule.name}</span>
              {rule.symbol && (
                <Badge variant="outline" className="font-mono text-[10px]">{rule.symbol}</Badge>
              )}
              {!rule.symbol && (
                <Badge variant="outline" className="text-[10px] text-muted-foreground">Any symbol</Badge>
              )}
              <Badge className={`text-[10px] border ${act.type === "BUY" ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30" : act.type === "SELL" ? "bg-rose-500/20 text-rose-300 border-rose-500/30" : "bg-blue-500/20 text-blue-300 border-blue-500/30"}`}>
                {act.type === "ALERT_ONLY" ? "Alert Only" : act.type}
              </Badge>
            </div>

            {/* Condition tags */}
            <div className="flex flex-wrap gap-1 mt-2">
              {conditionTags.length === 0
                ? <span className="text-[10px] text-muted-foreground/60">No conditions (triggers on any signal)</span>
                : conditionTags.map(t => (
                  <span key={t} className="text-[10px] bg-muted/40 border border-border rounded px-1.5 py-0.5 text-muted-foreground">{t}</span>
                ))
              }
              {rule.stopLossPct != null && (
                <span className="text-[10px] bg-rose-950/40 border border-rose-500/30 rounded px-1.5 py-0.5 text-rose-300 font-medium">
                  SL {rule.stopLossPct}%
                </span>
              )}
              {rule.takeProfitPct != null && (
                <span className="text-[10px] bg-emerald-950/40 border border-emerald-500/30 rounded px-1.5 py-0.5 text-emerald-300 font-medium">
                  TP {rule.takeProfitPct}%
                </span>
              )}
            </div>

            {/* Action detail */}
            <p className="text-[11px] text-muted-foreground mt-1.5">
              {act.type !== "ALERT_ONLY" && (
                <>
                  {act.quantityMode === "capital_pct"
                    ? `${act.capitalPct}% of capital`
                    : `${act.quantity ?? 1} shares`}
                  {" · "}{act.priceType} · {act.product === "C" ? "CNC (delivery)" : "MIS (intraday)"}
                  {" · "}
                </>
              )}
              Max {rule.maxTradesPerDay} trade{rule.maxTradesPerDay !== 1 ? "s" : ""}/day
              {" · "}Today: {rule.tradesTodayCount}
              {rule.lastTriggeredAt && ` · Last: ${timeAgo(rule.lastTriggeredAt)}`}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Switch
              checked={rule.enabled}
              onCheckedChange={v => onToggle(rule.id, v)}
            />
          </div>
        </div>

        <div className="flex gap-2 mt-3 pt-3 border-t border-border/40">
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={() => setShowTriggerInput(!showTriggerInput)}
          >
            <Play className="h-3 w-3 mr-1" /> Test Trigger
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 text-xs text-rose-400 hover:text-rose-300 hover:bg-rose-950/30"
            onClick={() => onDelete(rule.id)}
          >
            <Trash2 className="h-3 w-3 mr-1" /> Delete
          </Button>
        </div>

        {showTriggerInput && (
          <div className="flex gap-2 mt-2">
            <Input
              placeholder={rule.symbol ?? "Enter symbol (e.g. RELIANCE)"}
              value={triggerSymbol}
              onChange={e => setTriggerSymbol(e.target.value.toUpperCase())}
              className="h-7 text-xs font-mono"
            />
            <Button
              size="sm"
              className="h-7 text-xs bg-amber-600 hover:bg-amber-500"
              onClick={() => {
                if (!triggerSymbol) { toast.error("Enter a symbol"); return; }
                onTrigger(rule.id);
                setShowTriggerInput(false);
              }}
            >
              Fire
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ─── Backtest Panel ───────────────────────────────────────────────────────────

interface BacktestTrade {
  symbol: string;
  entryDate: string;
  entryPrice: number;
  exitDate: string;
  exitPrice: number;
  holdingDays: number;
  pnlPct: number;
  exitReason: "Stop Loss" | "Take Profit" | "Time Exit";
}
interface OptimizeCandidate {
  slPct: number | null;
  tpPct: number | null;
  holdingDays: number;
  totalTrades: number;
  winRate: number;
  totalPnlPct: number;
  calmarRatio: number;
  profitFactor: number;
  maxDrawdownPct: number;
  oosWinRate: number | null;
  oosPnlPct: number | null;
  oosCalmarRatio: number | null;
  robustnessScore: number | null;
  verdict: string | null;
  score: number;
}
interface OptimizeResult {
  symbol: string;
  lookbackDays: number;
  optimizeBy: string;
  totalCombinations: number;
  candidates: OptimizeCandidate[];
}

interface WFStats {
  totalTrades: number; wins: number; losses: number; winRate: number;
  totalPnlPct: number; avgPnlPct: number; maxWinPct: number; maxLossPct: number;
  avgHoldingDays: number; maxDrawdownPct: number; profitFactor: number; calmarRatio: number;
  stopLossCount: number; takeProfitCount: number; timeExitCount: number;
  period: string;
}
interface BacktestResult {
  symbol: string;
  lookbackDays: number;
  maxHoldingDays: number;
  stopLossPct: number | null;
  takeProfitPct: number | null;
  totalTrades: number;
  wins: number;
  losses: number;
  winRate: number;
  totalPnlPct: number;
  avgPnlPct: number;
  maxWinPct: number;
  maxLossPct: number;
  avgHoldingDays: number;
  maxDrawdownPct: number;
  profitFactor: number;
  calmarRatio: number;
  stopLossCount: number;
  takeProfitCount: number;
  timeExitCount: number;
  trades: BacktestTrade[];
  monteCarlo: {
    iterations: number;
    bands: Array<{ step: number; p5: number; p25: number; p50: number; p75: number; p95: number }>;
    finalP5: number; finalP25: number; finalP50: number; finalP75: number; finalP95: number;
    ruinPct: number;
  } | null;
  walkForward: {
    split: number;
    cutoffDate: string;
    inSample: WFStats;
    outOfSample: WFStats;
    robustnessScore: number;
    verdict: string;
  } | null;
}
interface CompareRuleResult extends Omit<BacktestResult, "symbol" | "lookbackDays" | "maxHoldingDays"> {
  rank: number;
  ruleId: number;
  ruleName: string;
  conditions: Record<string, any>;
}
interface CompareResult {
  symbol: string;
  lookbackDays: number;
  maxHoldingDays: number;
  results: CompareRuleResult[];
}

const RANK_MEDALS = ["🥇", "🥈", "🥉"];

function conditionBadges(c: Record<string, any>) {
  const badges: { label: string; color: string }[] = [];
  if (c.requireAboveVwap) badges.push({ label: "Above EMA20", color: "bg-blue-950/40 text-blue-300 border-blue-700/30" });
  if (c.requireMtfFull)   badges.push({ label: "EMA20>50", color: "bg-violet-950/40 text-violet-300 border-violet-700/30" });
  if (c.requirePullback)  badges.push({ label: "Pullback", color: "bg-amber-950/40 text-amber-300 border-amber-700/30" });
  if (c.requireBuyFlow)   badges.push({ label: "Vol Surge", color: "bg-cyan-950/40 text-cyan-300 border-cyan-700/30" });
  if (c.minVwapScore)     badges.push({ label: `Score≥${c.minVwapScore}`, color: "bg-emerald-950/40 text-emerald-300 border-emerald-700/30" });
  return badges;
}

function BacktestSharedConfig({
  lookbackDays, setLookbackDays, holdingDays, setHoldingDays, slPct, setSlPct, tpPct, setTpPct,
}: {
  lookbackDays: string; setLookbackDays: (v: string) => void;
  holdingDays: string;  setHoldingDays:  (v: string) => void;
  slPct: string;        setSlPct:        (v: string) => void;
  tpPct: string;        setTpPct:        (v: string) => void;
}) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground">Lookback</Label>
        <Select value={lookbackDays} onValueChange={setLookbackDays}>
          <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="30">30 days</SelectItem>
            <SelectItem value="60">60 days</SelectItem>
            <SelectItem value="90">90 days</SelectItem>
            <SelectItem value="180">180 days</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground">Max holding</Label>
        <Select value={holdingDays} onValueChange={setHoldingDays}>
          <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="5">5 days</SelectItem>
            <SelectItem value="10">10 days</SelectItem>
            <SelectItem value="20">20 days</SelectItem>
            <SelectItem value="30">30 days</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label className="text-xs text-rose-400">SL% override</Label>
        <Input placeholder="e.g. 2" value={slPct} onChange={e => setSlPct(e.target.value)}
          type="number" min="0.1" max="50" step="0.5" className="h-8 text-xs text-right" />
      </div>
      <div className="space-y-1">
        <Label className="text-xs text-emerald-400">TP% override</Label>
        <Input placeholder="e.g. 5" value={tpPct} onChange={e => setTpPct(e.target.value)}
          type="number" min="0.1" max="200" step="0.5" className="h-8 text-xs text-right" />
      </div>
    </div>
  );
}

function BacktestPanel({ rules }: { rules: AutoTradeRule[] }) {
  const [mode, setMode] = useState<"single" | "compare" | "optimize">("single");

  // Single mode state
  const [ruleId, setRuleId]             = useState<string>("none");
  const [symbol, setSymbol]             = useState("");
  const [lookbackDays, setLookbackDays] = useState("90");
  const [holdingDays, setHoldingDays]   = useState("10");
  const [slPct, setSlPct]               = useState("");
  const [tpPct, setTpPct]               = useState("");
  const [showTrades, setShowTrades]     = useState(false);
  const [result, setResult]             = useState<BacktestResult | null>(null);
  const [walkFwd, setWalkFwd]           = useState(false);

  // Optimize mode state
  const [optSymbol,  setOptSymbol]  = useState("");
  const [optLookback,setOptLookback]= useState("180");
  const [optBy,      setOptBy]      = useState("oosCalmar");
  const [optResult,  setOptResult]  = useState<OptimizeResult | null>(null);

  // Compare mode state
  const [selectedRuleIds, setSelectedRuleIds] = useState<Set<number>>(new Set());
  const [cmpSymbol, setCmpSymbol]             = useState("");
  const [cmpLookback, setCmpLookback]         = useState("90");
  const [cmpHolding, setCmpHolding]           = useState("10");
  const [cmpSl, setCmpSl]                     = useState("");
  const [cmpTp, setCmpTp]                     = useState("");
  const [compareResult, setCompareResult]     = useState<CompareResult | null>(null);

  const selectedRule = ruleId !== "none" ? rules.find(r => r.id === parseInt(ruleId)) : undefined;
  const symToUse = symbol.trim().toUpperCase() || selectedRule?.symbol || "";

  const toggleRuleId = (id: number) =>
    setSelectedRuleIds(prev => { const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s; });

  // Single mode mutation
  const singleMutation = useMutation<BacktestResult, Error, void>({
    mutationFn: async () => {
      if (!symToUse) throw new Error("Enter a symbol to backtest");
      const body: Record<string, unknown> = {
        symbol: symToUse,
        lookbackDays: parseInt(lookbackDays),
        maxHoldingDays: parseInt(holdingDays),
      };
      if (ruleId && ruleId !== "none") body.ruleId = parseInt(ruleId);
      if (slPct) body.stopLossPct  = parseFloat(slPct);
      if (tpPct) body.takeProfitPct = parseFloat(tpPct);
      if (walkFwd) body.walkForward = true;
      const r = await fetch(`${BASE}/api/autotrade/backtest`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error((j as any).error ?? "Backtest failed"); }
      return r.json();
    },
    onSuccess: data => { setResult(data); setShowTrades(false); },
    onError: err => toast.error(err.message),
  });

  // Compare mode mutation
  const compareMutation = useMutation<CompareResult, Error, void>({
    mutationFn: async () => {
      const sym = cmpSymbol.trim().toUpperCase();
      if (!sym) throw new Error("Enter a symbol to compare on");
      if (selectedRuleIds.size === 0) throw new Error("Select at least one rule to compare");
      const body: Record<string, unknown> = {
        ruleIds: Array.from(selectedRuleIds),
        symbol: sym,
        lookbackDays: parseInt(cmpLookback),
        maxHoldingDays: parseInt(cmpHolding),
      };
      if (cmpSl) body.stopLossPct  = parseFloat(cmpSl);
      if (cmpTp) body.takeProfitPct = parseFloat(cmpTp);
      const r = await fetch(`${BASE}/api/autotrade/backtest/compare`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error((j as any).error ?? "Compare failed"); }
      return r.json();
    },
    onSuccess: data => setCompareResult(data),
    onError: err => toast.error(err.message),
  });

  // Optimize mode mutation
  const optMutation = useMutation<OptimizeResult, Error, void>({
    mutationFn: async () => {
      const sym = optSymbol.trim().toUpperCase() || symToUse;
      if (!sym) throw new Error("Enter a symbol to sweep");
      const body: Record<string, unknown> = {
        symbol: sym,
        lookbackDays: parseInt(optLookback),
        optimizeBy: optBy,
      };
      if (ruleId && ruleId !== "none") body.ruleId = parseInt(ruleId);
      const r = await fetch(`${BASE}/api/autotrade/backtest/optimize`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error((j as any).error ?? "Sweep failed"); }
      return r.json();
    },
    onSuccess: data => setOptResult(data),
    onError: err => toast.error(err.message),
  });

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-violet-400" />
            <CardTitle className="text-sm">Strategy Backtest</CardTitle>
          </div>
          {/* Mode toggle */}
          <div className="flex rounded-md border border-border overflow-hidden text-[10px] shrink-0">
            <button
              className={`px-3 py-1.5 transition-colors ${mode === "single" ? "bg-violet-900/50 text-violet-200" : "text-muted-foreground hover:bg-muted/30"}`}
              onClick={() => setMode("single")}
            >
              Single
            </button>
            <button
              className={`px-3 py-1.5 border-l border-border transition-colors ${mode === "compare" ? "bg-violet-900/50 text-violet-200" : "text-muted-foreground hover:bg-muted/30"}`}
              onClick={() => setMode("compare")}
            >
              Compare Rules
            </button>
            <button
              className={`px-3 py-1.5 border-l border-border transition-colors ${mode === "optimize" ? "bg-violet-900/50 text-violet-200" : "text-muted-foreground hover:bg-muted/30"}`}
              onClick={() => setMode("optimize")}
            >
              Optimize
            </button>
          </div>
        </div>
        <CardDescription className="text-[11px]">
          {mode === "single"
            ? "Replay rule conditions on 1 year of daily bars to see how often they would have triggered and what the simulated P&L would be."
            : mode === "compare"
            ? "Run multiple saved rules on the same symbol and period — see which conditions perform best in a ranked table."
            : "Grid-search 108 Stop Loss / Take Profit / Holding-period combinations. Ranked by out-of-sample Calmar — finds the most robust parameters, not the most curve-fit ones."}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* ── SINGLE MODE ── */}
        {mode === "single" && (
          <>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">Rule (optional)</Label>
                <Select value={ruleId} onValueChange={setRuleId}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue placeholder="Custom / No rule" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Custom (no rule)</SelectItem>
                    {rules.map(r => (
                      <SelectItem key={r.id} value={String(r.id)}>{r.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">Symbol</Label>
                <Input
                  placeholder={selectedRule?.symbol ?? "RELIANCE"}
                  value={symbol}
                  onChange={e => setSymbol(e.target.value.toUpperCase())}
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">Lookback</Label>
                <Select value={lookbackDays} onValueChange={setLookbackDays}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="30">30 days</SelectItem>
                    <SelectItem value="60">60 days</SelectItem>
                    <SelectItem value="90">90 days</SelectItem>
                    <SelectItem value="180">180 days</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">Max holding</Label>
                <Select value={holdingDays} onValueChange={setHoldingDays}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="5">5 days</SelectItem>
                    <SelectItem value="10">10 days</SelectItem>
                    <SelectItem value="20">20 days</SelectItem>
                    <SelectItem value="30">30 days</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-rose-400">SL% override</Label>
                <Input
                  placeholder={selectedRule?.stopLossPct ? String(selectedRule.stopLossPct) : "e.g. 2"}
                  value={slPct} onChange={e => setSlPct(e.target.value)}
                  type="number" min="0.1" max="50" step="0.5" className="h-8 text-xs text-right"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-emerald-400">TP% override</Label>
                <Input
                  placeholder={selectedRule?.takeProfitPct ? String(selectedRule.takeProfitPct) : "e.g. 5"}
                  value={tpPct} onChange={e => setTpPct(e.target.value)}
                  type="number" min="0.1" max="200" step="0.5" className="h-8 text-xs text-right"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={walkFwd}
                onChange={e => setWalkFwd(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-violet-500"
              />
              <span className="text-[11px] text-muted-foreground">
                Walk-Forward Analysis <span className="text-violet-400/70">(IS 60% / OOS 40%)</span>
              </span>
            </label>

            <Button
              className="w-full h-8 text-xs bg-violet-700 hover:bg-violet-600"
              onClick={() => singleMutation.mutate()}
              disabled={singleMutation.isPending || !symToUse}
            >
              {singleMutation.isPending
                ? <><RefreshCw className="h-3 w-3 mr-1.5 animate-spin" /> Running backtest…</>
                : <><FlaskConical className="h-3 w-3 mr-1.5" /> Run Backtest{symToUse ? ` on ${symToUse}` : ""}</>
              }
            </Button>

            {result && (
              <div className="space-y-3 pt-1">
                <div className="flex items-center gap-2 text-[10px] text-muted-foreground flex-wrap">
                  <span className="font-mono font-semibold text-foreground">{result.symbol}</span>
                  <span>·</span><span>{result.lookbackDays}d lookback</span>
                  <span>·</span><span>max {result.maxHoldingDays}d hold</span>
                  {result.stopLossPct   && <><span>·</span><span className="text-rose-400">SL {result.stopLossPct}%</span></>}
                  {result.takeProfitPct && <><span>·</span><span className="text-emerald-400">TP {result.takeProfitPct}%</span></>}
                </div>

                {result.totalTrades === 0 ? (
                  <div className="rounded-lg border border-dashed p-6 text-center">
                    <p className="text-sm text-muted-foreground">No trades triggered in this period</p>
                    <p className="text-[11px] text-muted-foreground/60 mt-1">Try relaxing conditions or increasing the lookback window</p>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                      {[
                        {
                          label: "Total Trades",
                          value: String(result.totalTrades),
                          sub: `${result.wins}W / ${result.losses}L`,
                          color: "text-foreground",
                          tip: null,
                        },
                        {
                          label: "Win Rate",
                          value: `${result.winRate}%`,
                          sub: result.winRate >= 50 ? "Above 50% avg" : "Below 50% avg",
                          color: result.winRate >= 50 ? "text-emerald-400" : "text-rose-400",
                          tip: null,
                        },
                        {
                          label: "Avg P&L / Trade",
                          value: `${result.avgPnlPct > 0 ? "+" : ""}${result.avgPnlPct}%`,
                          sub: `Best +${result.maxWinPct}% · Worst ${result.maxLossPct}%`,
                          color: result.avgPnlPct >= 0 ? "text-emerald-400" : "text-rose-400",
                          tip: null,
                        },
                        {
                          label: "Total Return",
                          value: `${result.totalPnlPct > 0 ? "+" : ""}${result.totalPnlPct}%`,
                          sub: `Avg hold ${result.avgHoldingDays}d`,
                          color: result.totalPnlPct >= 0 ? "text-emerald-400" : "text-rose-400",
                          tip: null,
                        },
                        {
                          label: "Max Drawdown",
                          value: result.maxDrawdownPct === 0 ? "0%" : `${result.maxDrawdownPct.toFixed(2)}%`,
                          sub: "Worst peak-to-trough drop",
                          color: result.maxDrawdownPct < -5 ? "text-rose-400" : result.maxDrawdownPct < -2 ? "text-amber-400" : "text-emerald-400",
                          tip: "Largest cumulative loss from a local peak before recovering",
                        },
                        {
                          label: "Profit Factor",
                          value: result.profitFactor >= 99 ? "∞" : String(result.profitFactor),
                          sub: result.profitFactor >= 2 ? "Excellent (≥2)" : result.profitFactor >= 1.5 ? "Good (≥1.5)" : result.profitFactor >= 1 ? "Marginal (≥1)" : "Losing (<1)",
                          color: result.profitFactor >= 2 ? "text-emerald-400" : result.profitFactor >= 1 ? "text-amber-400" : "text-rose-400",
                          tip: "Gross winning P&L ÷ gross losing P&L — above 1.5 is generally good",
                        },
                      ].map(s => (
                        <div key={s.label} className="rounded-lg border bg-card p-2.5" title={s.tip ?? undefined}>
                          <p className="text-[10px] text-muted-foreground mb-0.5">{s.label}</p>
                          <p className={`text-base font-bold ${s.color}`}>{s.value}</p>
                          <p className="text-[10px] text-muted-foreground/70 truncate">{s.sub}</p>
                        </div>
                      ))}
                    </div>

                    {/* Calmar Ratio — full-width highlighted banner */}
                    {(() => {
                      const c = result.calmarRatio;
                      const isInf  = c >= 99;
                      const label  = isInf ? "∞" : c.toFixed(2);
                      const qual   = isInf    ? { text: "No drawdown — all trades profitable", color: "text-emerald-400", bar: "bg-emerald-500" }
                                   : c >= 2   ? { text: "Excellent risk-adjusted return (≥2)", color: "text-emerald-400", bar: "bg-emerald-500" }
                                   : c >= 1   ? { text: "Good risk-adjusted return (≥1)",      color: "text-emerald-300", bar: "bg-emerald-600" }
                                   : c >= 0.5 ? { text: "Moderate — reward/risk acceptable",   color: "text-amber-400",   bar: "bg-amber-500"  }
                                   : c >= 0   ? { text: "Weak — return barely covers drawdown", color: "text-orange-400",  bar: "bg-orange-500" }
                                   :            { text: "Negative — strategy lost money",        color: "text-rose-400",    bar: "bg-rose-500"   };
                      const pct = isInf ? 100 : Math.min(100, Math.max(0, (c / 3) * 100));
                      return (
                        <div
                          className="rounded-lg border bg-card p-3 flex items-center gap-4"
                          title="Calmar Ratio = Total Return ÷ |Max Drawdown|. Measures how much return you earn per unit of drawdown pain. Higher is better."
                        >
                          <div className="shrink-0">
                            <p className="text-[10px] text-muted-foreground">Calmar Ratio</p>
                            <p className={`text-2xl font-bold tabular-nums ${qual.color}`}>{label}</p>
                          </div>
                          <div className="flex-1 min-w-0 space-y-1.5">
                            <p className="text-[11px] text-muted-foreground/80">{qual.text}</p>
                            <div className="relative h-1.5 w-full rounded-full bg-muted/40 overflow-hidden">
                              <div
                                className={`absolute inset-y-0 left-0 rounded-full ${qual.bar}`}
                                style={{ width: `${pct}%`, transition: "width 0.6s ease" }}
                              />
                            </div>
                            <p className="text-[9px] text-muted-foreground/50">
                              {result.totalPnlPct > 0 ? "+" : ""}{result.totalPnlPct}% return ÷ {Math.abs(result.maxDrawdownPct)}% drawdown
                            </p>
                          </div>
                        </div>
                      );
                    })()}

                    {/* ── Equity Curve ── */}
                    {(() => {
                      let cum = 0;
                      const chartData = [
                        { date: "Start", cumPnl: 0, pnlPct: null as number | null, exitReason: null as string | null },
                        ...result.trades.map(t => {
                          cum = parseFloat((cum + t.pnlPct).toFixed(2));
                          return { date: t.exitDate.slice(5), cumPnl: cum, pnlPct: t.pnlPct, exitReason: t.exitReason };
                        }),
                      ];
                      const isPositive = cum >= 0;
                      const color = isPositive ? "#34d399" : "#f87171";
                      const gradId = `eq-${isPositive ? "g" : "r"}`;
                      const yMin = Math.min(0, ...chartData.map(d => d.cumPnl));
                      const yMax = Math.max(0, ...chartData.map(d => d.cumPnl));
                      const pad = Math.max((yMax - yMin) * 0.12, 0.5);
                      return (
                        <div className="rounded-lg border bg-card/50 p-3">
                          <div className="flex items-center justify-between mb-2">
                            <p className="text-[10px] text-muted-foreground font-medium">Cumulative P&L Curve</p>
                            <span className={`text-[10px] font-bold ${isPositive ? "text-emerald-400" : "text-rose-400"}`}>
                              {cum > 0 ? "+" : ""}{cum.toFixed(2)}% total
                            </span>
                          </div>
                          <ResponsiveContainer width="100%" height={120}>
                            <AreaChart data={chartData} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                              <defs>
                                <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                                  <stop offset="5%"  stopColor={color} stopOpacity={0.25} />
                                  <stop offset="95%" stopColor={color} stopOpacity={0.02} />
                                </linearGradient>
                              </defs>
                              <XAxis
                                dataKey="date"
                                tick={{ fontSize: 9, fill: "#6b7280" }}
                                tickLine={false}
                                axisLine={false}
                                interval="preserveStartEnd"
                              />
                              <YAxis
                                domain={[yMin - pad, yMax + pad]}
                                tick={{ fontSize: 9, fill: "#6b7280" }}
                                tickLine={false}
                                axisLine={false}
                                tickFormatter={v => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`}
                                width={44}
                              />
                              <Tooltip
                                contentStyle={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 6, fontSize: 11 }}
                                labelStyle={{ color: "#94a3b8", fontSize: 10 }}
                                formatter={(value: number, _name: string, props: any) => {
                                  const lines: [string, string][] = [
                                    [`${value > 0 ? "+" : ""}${value.toFixed(2)}%`, "Cumulative P&L"],
                                  ];
                                  if (props.payload?.pnlPct != null) {
                                    lines.push([`${props.payload.pnlPct > 0 ? "+" : ""}${props.payload.pnlPct}%`, "Trade P&L"]);
                                  }
                                  if (props.payload?.exitReason) {
                                    lines.push([props.payload.exitReason, "Exit"]);
                                  }
                                  return lines;
                                }}
                              />
                              <ReferenceLine y={0} stroke="#374151" strokeDasharray="3 3" />
                              <Area
                                type="monotone"
                                dataKey="cumPnl"
                                stroke={color}
                                strokeWidth={1.5}
                                fill={`url(#${gradId})`}
                                dot={false}
                                activeDot={{ r: 3, fill: color }}
                                isAnimationActive={false}
                              />
                            </AreaChart>
                          </ResponsiveContainer>
                        </div>
                      );
                    })()}

                    {/* ── Monte Carlo Fan Chart ── */}
                    {result.monteCarlo && (() => {
                      const mc = result.monteCarlo;

                      // Build actual cumulative curve aligned to MC steps
                      let cum = 0;
                      const actualByStep: number[] = result.trades.map(t => {
                        cum = parseFloat((cum + t.pnlPct).toFixed(2));
                        return cum;
                      });

                      // Merge MC bands + actual into one data array (step 0 = Start)
                      const mcData = [
                        { label: "Start", p5: 0, p25: 0, p50: 0, p75: 0, p95: 0, actual: 0 },
                        ...mc.bands.map((b, i) => ({
                          label: `T${b.step}`,
                          p5:  b.p5,
                          p25: b.p25,
                          p50: b.p50,
                          p75: b.p75,
                          p95: b.p95,
                          actual: actualByStep[i] ?? null,
                        })),
                      ];

                      const allVals = mc.bands.flatMap(b => [b.p5, b.p95]);
                      const yMin = Math.min(0, ...allVals);
                      const yMax = Math.max(0, ...allVals);
                      const yPad = Math.max((yMax - yMin) * 0.1, 1);

                      const ruinColor = mc.ruinPct >= 30 ? "text-rose-400"
                                      : mc.ruinPct >= 10 ? "text-amber-400"
                                      :                    "text-emerald-400";

                      const p50color = mc.finalP50 >= 0 ? "#a78bfa" : "#f87171";

                      return (
                        <div className="rounded-lg border bg-card/50 p-3 space-y-2">
                          {/* Header */}
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-1.5">
                                <p className="text-[10px] text-muted-foreground font-medium">Monte Carlo Simulation</p>
                                <span className="rounded-full bg-violet-950/60 border border-violet-700/30 px-1.5 text-[8px] text-violet-300">
                                  {mc.iterations} iterations
                                </span>
                              </div>
                              <p className="text-[9px] text-muted-foreground/50 mt-0.5">
                                Trade order shuffled randomly — shows the range of outcomes if luck were different
                              </p>
                            </div>
                            <span className={`text-[10px] font-bold ${ruinColor} shrink-0`}>
                              Ruin: {mc.ruinPct}%
                            </span>
                          </div>

                          {/* Fan chart */}
                          <ResponsiveContainer width="100%" height={150}>
                            <ComposedChart data={mcData} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                              <defs>
                                {/* Outer band gradient p5→p95 */}
                                <linearGradient id="mc-outer" x1="0" y1="0" x2="0" y2="1">
                                  <stop offset="0%"   stopColor="#7c3aed" stopOpacity={0.12} />
                                  <stop offset="100%" stopColor="#7c3aed" stopOpacity={0.04} />
                                </linearGradient>
                                {/* Inner band gradient p25→p75 */}
                                <linearGradient id="mc-inner" x1="0" y1="0" x2="0" y2="1">
                                  <stop offset="0%"   stopColor="#7c3aed" stopOpacity={0.25} />
                                  <stop offset="100%" stopColor="#7c3aed" stopOpacity={0.10} />
                                </linearGradient>
                              </defs>
                              <XAxis
                                dataKey="label"
                                tick={{ fontSize: 8, fill: "#6b7280" }}
                                tickLine={false} axisLine={false}
                                interval="preserveStartEnd"
                              />
                              <YAxis
                                domain={[yMin - yPad, yMax + yPad]}
                                tick={{ fontSize: 9, fill: "#6b7280" }}
                                tickLine={false} axisLine={false}
                                tickFormatter={v => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`}
                                width={44}
                              />
                              <Tooltip
                                contentStyle={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 6, fontSize: 10 }}
                                labelStyle={{ color: "#94a3b8", fontSize: 9 }}
                                formatter={(value: number, name: string) => {
                                  const labels: Record<string, string> = {
                                    p5: "P5 (worst 5%)", p25: "P25", p50: "Median (P50)",
                                    p75: "P75", p95: "P95 (best 5%)", actual: "Actual path",
                                  };
                                  return [`${value > 0 ? "+" : ""}${value.toFixed(2)}%`, labels[name] ?? name];
                                }}
                              />
                              <ReferenceLine y={0} stroke="#374151" strokeDasharray="3 3" />

                              {/* Outer band: faint fill up to p95, erase below p5 */}
                              <Area type="monotone" dataKey="p95" fill="url(#mc-outer)" stroke="#7c3aed" strokeWidth={0.5} strokeOpacity={0.3} dot={false} isAnimationActive={false} />
                              <Area type="monotone" dataKey="p5"  fill="#0c1628"         stroke="#7c3aed" strokeWidth={0.5} strokeOpacity={0.3} dot={false} isAnimationActive={false} />

                              {/* Inner band: stronger fill up to p75, erase below p25 */}
                              <Area type="monotone" dataKey="p75" fill="url(#mc-inner)" stroke="#8b5cf6" strokeWidth={0.7} strokeOpacity={0.5} dot={false} isAnimationActive={false} />
                              <Area type="monotone" dataKey="p25" fill="#0c1628"        stroke="#8b5cf6" strokeWidth={0.7} strokeOpacity={0.5} dot={false} isAnimationActive={false} />

                              {/* Median (p50) — violet dashed */}
                              <Line type="monotone" dataKey="p50" stroke={p50color} strokeWidth={1.5} strokeDasharray="5 3" dot={false} isAnimationActive={false} />

                              {/* Actual equity curve — bright white/cyan on top */}
                              <Line type="monotone" dataKey="actual" stroke="#22d3ee" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
                            </ComposedChart>
                          </ResponsiveContainer>

                          {/* Legend */}
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[9px] text-muted-foreground px-1">
                            <span className="flex items-center gap-1"><span className="inline-block w-3 h-0.5 bg-cyan-400 rounded" /> Actual path</span>
                            <span className="flex items-center gap-1"><span className="inline-block w-3 h-0.5 bg-violet-400 rounded" style={{ backgroundImage: "repeating-linear-gradient(90deg,#a78bfa 0,#a78bfa 4px,transparent 4px,transparent 7px)" }} /> Median (P50)</span>
                            <span className="flex items-center gap-1"><span className="inline-block w-3 h-2 rounded opacity-50" style={{ background: "rgba(124,58,237,0.25)" }} /> P25–P75 band</span>
                            <span className="flex items-center gap-1"><span className="inline-block w-3 h-2 rounded opacity-30" style={{ background: "rgba(124,58,237,0.12)" }} /> P5–P95 band</span>
                          </div>

                          {/* Final distribution stats */}
                          <div className="grid grid-cols-5 gap-1 pt-1 border-t border-border/50">
                            {[
                              { label: "P5", val: mc.finalP5,  sub: "worst 5%" },
                              { label: "P25", val: mc.finalP25, sub: "25th pct" },
                              { label: "P50", val: mc.finalP50, sub: "median" },
                              { label: "P75", val: mc.finalP75, sub: "75th pct" },
                              { label: "P95", val: mc.finalP95, sub: "best 5%" },
                            ].map(({ label, val, sub }) => (
                              <div key={label} className="text-center">
                                <p className="text-[8px] text-muted-foreground/60">{label}</p>
                                <p className={`text-[11px] font-bold tabular-nums ${val >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                  {val > 0 ? "+" : ""}{val.toFixed(1)}%
                                </p>
                                <p className="text-[8px] text-muted-foreground/40">{sub}</p>
                              </div>
                            ))}
                          </div>

                          {/* Ruin probability explanation */}
                          <p className="text-[9px] text-muted-foreground/50 leading-relaxed">
                            <span className={`font-semibold ${ruinColor}`}>{mc.ruinPct}% ruin risk</span>
                            {" "}— share of simulations where cumulative P&L touched −20% or worse at any point.
                            {" "}P25–P75 band is your 50% confidence interval for final return.
                          </p>
                        </div>
                      );
                    })()}

                    <div className="flex flex-wrap gap-1.5 text-[10px]">
                      <span className="rounded-full border border-rose-500/30 bg-rose-950/20 px-2 py-0.5 text-rose-300">SL exits: {result.stopLossCount}</span>
                      <span className="rounded-full border border-emerald-500/30 bg-emerald-950/20 px-2 py-0.5 text-emerald-300">TP exits: {result.takeProfitCount}</span>
                      <span className="rounded-full border border-muted/50 bg-muted/20 px-2 py-0.5 text-muted-foreground">Time exits: {result.timeExitCount}</span>
                    </div>

                    {/* ── Walk-Forward Analysis Panel ────────────────── */}
                    {result.walkForward && (() => {
                      const wf = result.walkForward!;
                      const scoreColor =
                        wf.robustnessScore >= 70 ? "text-emerald-400" :
                        wf.robustnessScore >= 50 ? "text-amber-400"   :
                        wf.robustnessScore >= 30 ? "text-orange-400"  : "text-rose-400";
                      const barColor =
                        wf.robustnessScore >= 70 ? "bg-emerald-500" :
                        wf.robustnessScore >= 50 ? "bg-amber-500"   :
                        wf.robustnessScore >= 30 ? "bg-orange-500"  : "bg-rose-500";

                      // Build dual equity curves from raw trades
                      const isTrades  = result.trades.filter(t => t.entryDate <= wf.cutoffDate);
                      const oosTrades = result.trades.filter(t => t.entryDate >  wf.cutoffDate);

                      let isCum  = 0;
                      const isPoints = [{ idx: 0, isPnl: 0 as number | null, oosPnl: null as number | null },
                        ...isTrades.map((t, i)  => { isCum  += t.pnlPct; return { idx: i + 1,  isPnl: parseFloat(isCum.toFixed(2)),  oosPnl: null }; })];
                      let oosCum = 0;
                      const oosPoints = [{ idx: 0, isPnl: null as number | null, oosPnl: 0 as number | null },
                        ...oosTrades.map((t, i) => { oosCum += t.pnlPct; return { idx: i + 1, isPnl: null, oosPnl: parseFloat(oosCum.toFixed(2)) }; })];

                      // Stitch: IS points first (index 0..n), then OOS reset to 0 (index n..n+m)
                      const baseLen = isPoints.length;
                      const chartData: Array<{ x: number; is: number | null; oos: number | null; label: string }> = [
                        ...isPoints.map((p, i) => ({ x: i, is: p.isPnl, oos: null as number | null, label: i === 0 ? "Start" : `I${i}` })),
                        ...oosPoints.slice(1).map((p, i) => ({ x: baseLen + i, is: null as number | null, oos: p.oosPnl, label: i === 0 ? "OOS↓" : `O${i + 1}` })),
                      ];
                      const splitX = baseLen - 1;

                      const wfRows: Array<{ label: string; is: string; oos: string; oosGood?: boolean }> = [
                        { label: "Trades",       is: String(wf.inSample.totalTrades),                  oos: String(wf.outOfSample.totalTrades) },
                        { label: "Win Rate",     is: `${wf.inSample.winRate}%`,                        oos: `${wf.outOfSample.winRate}%`,       oosGood: wf.outOfSample.winRate >= wf.inSample.winRate * 0.85 },
                        { label: "Total P&L",    is: `${wf.inSample.totalPnlPct > 0 ? "+" : ""}${wf.inSample.totalPnlPct.toFixed(1)}%`,   oos: `${wf.outOfSample.totalPnlPct > 0 ? "+" : ""}${wf.outOfSample.totalPnlPct.toFixed(1)}%`, oosGood: wf.outOfSample.totalPnlPct > 0 },
                        { label: "Max DD",       is: `${wf.inSample.maxDrawdownPct.toFixed(1)}%`,      oos: `${wf.outOfSample.maxDrawdownPct.toFixed(1)}%`, oosGood: Math.abs(wf.outOfSample.maxDrawdownPct) <= Math.abs(wf.inSample.maxDrawdownPct) * 1.5 },
                        { label: "Profit Factor",is: wf.inSample.profitFactor >= 99 ? "∞" : String(wf.inSample.profitFactor),  oos: wf.outOfSample.profitFactor >= 99 ? "∞" : String(wf.outOfSample.profitFactor), oosGood: wf.outOfSample.profitFactor >= 1 },
                        { label: "Calmar",       is: wf.inSample.calmarRatio >= 99 ? "∞" : String(wf.inSample.calmarRatio),    oos: wf.outOfSample.calmarRatio >= 99 ? "∞" : String(wf.outOfSample.calmarRatio),    oosGood: wf.outOfSample.calmarRatio > 0 },
                      ];

                      return (
                        <div className="rounded-lg border border-violet-500/20 bg-violet-950/10 p-3 space-y-3">
                          {/* Header */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] font-semibold text-violet-300 uppercase tracking-wider">Walk-Forward</span>
                              <span className="text-[10px] text-muted-foreground">IS {Math.round(wf.split * 100)}% / OOS {Math.round((1 - wf.split) * 100)}%</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className={`text-sm font-bold tabular-nums ${scoreColor}`}>{wf.robustnessScore}</span>
                              <span className="text-[10px] text-muted-foreground">/100</span>
                            </div>
                          </div>

                          {/* Robustness bar + verdict */}
                          <div className="space-y-1">
                            <div className="h-1.5 rounded-full bg-muted/30 overflow-hidden">
                              <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${wf.robustnessScore}%` }} />
                            </div>
                            <p className={`text-[10px] font-medium ${scoreColor}`}>{wf.verdict}</p>
                          </div>

                          {/* IS vs OOS comparison table */}
                          <div className="rounded-md border border-border overflow-hidden">
                            <div className="grid grid-cols-3 gap-0 bg-muted/30 px-2 py-1 text-[9px] text-muted-foreground font-semibold uppercase tracking-wider">
                              <span>Metric</span>
                              <span className="text-center text-violet-300">In-Sample</span>
                              <span className="text-center text-cyan-300">Out-of-Sample</span>
                            </div>
                            {wfRows.map(row => (
                              <div key={row.label} className="grid grid-cols-3 gap-0 px-2 py-1 text-[10px] border-t border-border/50 hover:bg-muted/5">
                                <span className="text-muted-foreground">{row.label}</span>
                                <span className="text-center text-violet-200 font-mono">{row.is}</span>
                                <span className={`text-center font-mono ${row.oosGood === undefined ? "text-cyan-200" : row.oosGood ? "text-emerald-400" : "text-rose-400"}`}>{row.oos}</span>
                              </div>
                            ))}
                            <div className="grid grid-cols-3 gap-0 px-2 py-1 text-[9px] border-t border-border/50 bg-muted/10">
                              <span className="text-muted-foreground/60 col-span-1">Period</span>
                              <span className="text-center text-violet-200/50 font-mono col-span-1 truncate">{wf.inSample.period.split(" → ")[0]}</span>
                              <span className="text-center text-cyan-200/50 font-mono col-span-1 truncate">{wf.outOfSample.period.split(" → ")[0]}</span>
                            </div>
                          </div>

                          {/* Dual equity curve */}
                          {chartData.length > 2 && (
                            <div>
                              <p className="text-[9px] text-muted-foreground mb-1">
                                <span className="text-violet-400">■</span> In-Sample &nbsp;
                                <span className="text-cyan-400">■</span> Out-of-Sample (independent P&amp;L)
                              </p>
                              <ResponsiveContainer width="100%" height={110}>
                                <ComposedChart data={chartData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                                  <XAxis dataKey="x" hide />
                                  <YAxis tick={{ fontSize: 9 }} tickFormatter={v => `${v > 0 ? "+" : ""}${v.toFixed(0)}%`} />
                                  <Tooltip
                                    contentStyle={{ background: "#0f172a", border: "1px solid #334155", borderRadius: 6, fontSize: 10 }}
                                    formatter={(v: number, name: string) => [`${v > 0 ? "+" : ""}${v.toFixed(2)}%`, name === "is" ? "In-Sample" : "Out-of-Sample"]}
                                    labelFormatter={(x: number) => chartData[x]?.label ?? ""}
                                  />
                                  <ReferenceLine y={0} stroke="#334155" strokeDasharray="3 3" />
                                  <ReferenceLine x={splitX} stroke="#7c3aed" strokeDasharray="4 2" label={{ value: "↓OOS", position: "top", fontSize: 8, fill: "#a78bfa" }} />
                                  <Area
                                    type="monotone" dataKey="is"
                                    stroke="#8b5cf6" strokeWidth={1.5}
                                    fill="#8b5cf6" fillOpacity={0.15}
                                    dot={false} connectNulls={false}
                                    name="is"
                                  />
                                  <Line
                                    type="monotone" dataKey="oos"
                                    stroke="#22d3ee" strokeWidth={1.5}
                                    dot={false} connectNulls={false}
                                    name="oos"
                                  />
                                </ComposedChart>
                              </ResponsiveContainer>
                            </div>
                          )}

                          {/* Insufficient OOS trades warning */}
                          {wf.outOfSample.totalTrades < 2 && (
                            <p className="text-[10px] text-amber-400/80">
                              ⚠ Only {wf.outOfSample.totalTrades} OOS trade(s) — increase lookback or relax conditions for a meaningful out-of-sample test.
                            </p>
                          )}
                        </div>
                      );
                    })()}

                    <button
                      className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
                      onClick={() => setShowTrades(v => !v)}
                    >
                      {showTrades
                        ? <><ChevronUp className="h-3 w-3" /> Hide trade log</>
                        : <><ChevronDown className="h-3 w-3" /> Show {result.trades.length} simulated trades</>
                      }
                    </button>

                    {showTrades && (
                      <div className="rounded-lg border overflow-hidden">
                        <div className="grid grid-cols-6 gap-0 bg-muted/30 px-3 py-1.5 text-[10px] text-muted-foreground font-medium">
                          <span>Entry Date</span>
                          <span className="text-right">Entry ₹</span>
                          <span>Exit Date</span>
                          <span className="text-right">Exit ₹</span>
                          <span className="text-right">Days</span>
                          <span className="text-right">P&L %</span>
                        </div>
                        <div className="divide-y divide-border max-h-72 overflow-y-auto">
                          {result.trades.slice().reverse().map((t, i) => (
                            <div key={i} className="grid grid-cols-6 gap-0 px-3 py-1.5 text-[10px] hover:bg-muted/10">
                              <span className="font-mono text-muted-foreground">{t.entryDate}</span>
                              <span className="text-right font-mono">₹{t.entryPrice.toLocaleString("en-IN")}</span>
                              <span className="font-mono text-muted-foreground">{t.exitDate}</span>
                              <span className="text-right font-mono">₹{t.exitPrice.toLocaleString("en-IN")}</span>
                              <span className="text-right text-muted-foreground">{t.holdingDays}d</span>
                              <span className={`text-right font-semibold ${t.pnlPct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                {t.pnlPct >= 0 ? "+" : ""}{t.pnlPct}%
                                <span className="ml-1 font-normal text-muted-foreground/60">
                                  {t.exitReason === "Stop Loss" ? "SL" : t.exitReason === "Take Profit" ? "TP" : "T"}
                                </span>
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </>
        )}

        {/* ── COMPARE MODE ── */}
        {mode === "compare" && (
          <>
            {rules.length === 0 ? (
              <div className="rounded-lg border border-dashed p-8 text-center">
                <FlaskConical className="h-6 w-6 mx-auto mb-2 text-muted-foreground/40" />
                <p className="text-sm text-muted-foreground">No saved rules to compare</p>
                <p className="text-[11px] text-muted-foreground/60 mt-1">Create auto-trade rules first, then compare them here</p>
              </div>
            ) : (
              <>
                {/* Symbol row */}
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">Symbol to test all rules on</Label>
                  <Input
                    placeholder="RELIANCE"
                    value={cmpSymbol}
                    onChange={e => setCmpSymbol(e.target.value.toUpperCase())}
                    className="h-8 text-xs font-mono max-w-48"
                  />
                </div>

                {/* Shared config */}
                <BacktestSharedConfig
                  lookbackDays={cmpLookback} setLookbackDays={setCmpLookback}
                  holdingDays={cmpHolding}   setHoldingDays={setCmpHolding}
                  slPct={cmpSl}              setSlPct={setCmpSl}
                  tpPct={cmpTp}              setTpPct={setCmpTp}
                />

                {/* Rule checkboxes */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs text-muted-foreground">Select rules to compare</Label>
                    <div className="flex gap-2">
                      <button className="text-[10px] text-violet-400 hover:text-violet-300" onClick={() => setSelectedRuleIds(new Set(rules.map(r => r.id)))}>All</button>
                      <span className="text-[10px] text-muted-foreground/40">·</span>
                      <button className="text-[10px] text-muted-foreground hover:text-foreground" onClick={() => setSelectedRuleIds(new Set())}>None</button>
                    </div>
                  </div>
                  <div className="rounded-lg border divide-y divide-border max-h-52 overflow-y-auto">
                    {rules.map(r => {
                      const checked = selectedRuleIds.has(r.id);
                      const badges = conditionBadges(r.conditions as Record<string, any>);
                      return (
                        <label key={r.id} className={`flex items-start gap-3 px-3 py-2.5 cursor-pointer hover:bg-muted/10 transition-colors ${checked ? "bg-violet-950/20" : ""}`}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleRuleId(r.id)}
                            className="mt-0.5 accent-violet-500"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-medium truncate">{r.name}</span>
                              {r.symbol && <span className="text-[10px] font-mono text-muted-foreground">{r.symbol}</span>}
                            </div>
                            {badges.length > 0 && (
                              <div className="flex flex-wrap gap-1 mt-1">
                                {badges.map(b => (
                                  <span key={b.label} className={`rounded-full border px-1.5 py-0 text-[9px] ${b.color}`}>{b.label}</span>
                                ))}
                                {(r.stopLossPct || r.takeProfitPct) && (
                                  <>
                                    {r.stopLossPct   && <span className="rounded-full border border-rose-700/30 bg-rose-950/30 px-1.5 py-0 text-[9px] text-rose-300">SL {r.stopLossPct}%</span>}
                                    {r.takeProfitPct && <span className="rounded-full border border-emerald-700/30 bg-emerald-950/30 px-1.5 py-0 text-[9px] text-emerald-300">TP {r.takeProfitPct}%</span>}
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        </label>
                      );
                    })}
                  </div>
                  {selectedRuleIds.size > 0 && (
                    <p className="text-[10px] text-muted-foreground">{selectedRuleIds.size} rule{selectedRuleIds.size > 1 ? "s" : ""} selected</p>
                  )}
                </div>

                <Button
                  className="w-full h-8 text-xs bg-violet-700 hover:bg-violet-600"
                  onClick={() => compareMutation.mutate()}
                  disabled={compareMutation.isPending || !cmpSymbol.trim() || selectedRuleIds.size === 0}
                >
                  {compareMutation.isPending
                    ? <><RefreshCw className="h-3 w-3 mr-1.5 animate-spin" /> Comparing rules…</>
                    : <><FlaskConical className="h-3 w-3 mr-1.5" /> Compare {selectedRuleIds.size > 0 ? selectedRuleIds.size : ""} Rule{selectedRuleIds.size !== 1 ? "s" : ""}{cmpSymbol.trim() ? ` on ${cmpSymbol.trim().toUpperCase()}` : ""}</>
                  }
                </Button>

                {/* Compare results table */}
                {compareResult && (
                  <div className="space-y-3 pt-1">
                    <div className="flex items-center gap-2 text-[10px] text-muted-foreground flex-wrap">
                      <span className="font-mono font-semibold text-foreground">{compareResult.symbol}</span>
                      <span>·</span><span>{compareResult.lookbackDays}d lookback</span>
                      <span>·</span><span>max {compareResult.maxHoldingDays}d hold</span>
                      <span>·</span><span>{compareResult.results.length} rules ranked by Calmar</span>
                    </div>

                    {compareResult.results.length === 0 ? (
                      <div className="rounded-lg border border-dashed p-6 text-center">
                        <p className="text-sm text-muted-foreground">No results returned</p>
                      </div>
                    ) : (
                      <div className="rounded-lg border overflow-hidden">
                        {/* Table header — 8 cols: # · Rule · Trades · Win% · Avg P&L · Total · Calmar · Drawdown */}
                        <div className="grid bg-muted/30 px-3 py-2 text-[10px] text-muted-foreground font-medium"
                          style={{ gridTemplateColumns: "2rem 1fr 3rem 4rem 4.5rem 4.5rem 4.5rem 4.5rem" }}>
                          <span>#</span>
                          <span>Rule</span>
                          <span className="text-center">Trades</span>
                          <span className="text-right">Win%</span>
                          <span className="text-right">Avg P&L</span>
                          <span className="text-right">Total Ret.</span>
                          <span className="text-right font-semibold text-violet-400" title="Calmar = Total Return ÷ |Max Drawdown|">Calmar ↓</span>
                          <span className="text-right">Max DD</span>
                        </div>

                        <div className="divide-y divide-border">
                          {compareResult.results.map((r, idx) => {
                            const medal   = RANK_MEDALS[idx] ?? `${idx + 1}`;
                            const isTop   = idx === 0 && r.totalTrades > 0;
                            const badges  = conditionBadges(r.conditions as Record<string, any>);
                            const noTrade = r.totalTrades === 0;

                            // Calmar colouring
                            const calmar = r.calmarRatio ?? 0;
                            const calmarIsInf = calmar >= 99;
                            const calmarLabel = calmarIsInf ? "∞" : calmar.toFixed(2);
                            const calmarColor = noTrade       ? "text-muted-foreground/40"
                                              : calmar >= 2   ? "text-emerald-400"
                                              : calmar >= 1   ? "text-emerald-300"
                                              : calmar >= 0.5 ? "text-amber-400"
                                              : calmar >= 0   ? "text-orange-400"
                                              :                 "text-rose-400";

                            // Mini Calmar bar (0–3 scale → 0–100%)
                            const calmarPct = calmarIsInf ? 100 : Math.min(100, Math.max(0, (calmar / 3) * 100));
                            const calmarBarColor = noTrade       ? "bg-muted/20"
                                                 : calmar >= 2   ? "bg-emerald-500"
                                                 : calmar >= 1   ? "bg-emerald-600"
                                                 : calmar >= 0.5 ? "bg-amber-500"
                                                 :                 "bg-rose-500";

                            // Max drawdown colouring
                            const dd     = r.maxDrawdownPct ?? 0;
                            const ddLabel = noTrade ? "—" : dd === 0 ? "0%" : `${dd.toFixed(2)}%`;
                            const ddColor = noTrade  ? "text-muted-foreground/40"
                                          : dd < -5  ? "text-rose-400"
                                          : dd < -2  ? "text-amber-400"
                                          :             "text-emerald-400";

                            return (
                              <div
                                key={r.ruleId}
                                className={`grid items-start px-3 py-2.5 hover:bg-muted/10 transition-colors ${isTop ? "bg-violet-950/10" : ""}`}
                                style={{ gridTemplateColumns: "2rem 1fr 3rem 4rem 4.5rem 4.5rem 4.5rem 4.5rem" }}
                              >
                                {/* Rank */}
                                <span className="text-base leading-none pt-0.5">{medal}</span>

                                {/* Rule name + condition badges + SL/TP */}
                                <div className="min-w-0">
                                  <p className="text-xs font-medium truncate">{r.ruleName}</p>
                                  <div className="flex flex-wrap gap-0.5 mt-0.5">
                                    {badges.slice(0, 2).map(b => (
                                      <span key={b.label} className={`rounded-full border px-1 text-[8px] ${b.color}`}>{b.label}</span>
                                    ))}
                                    {badges.length > 2 && <span className="text-[8px] text-muted-foreground">+{badges.length - 2}</span>}
                                    {r.stopLossPct   && <span className="rounded-full border border-rose-700/30 bg-rose-950/20 px-1 text-[8px] text-rose-300">SL{r.stopLossPct}%</span>}
                                    {r.takeProfitPct && <span className="rounded-full border border-emerald-700/30 bg-emerald-950/20 px-1 text-[8px] text-emerald-300">TP{r.takeProfitPct}%</span>}
                                  </div>
                                  {r.totalTrades > 0 && (
                                    <p className="text-[8px] text-muted-foreground/50 mt-0.5">avg {r.avgHoldingDays}d hold</p>
                                  )}
                                </div>

                                {/* Trades */}
                                <span className="text-center text-xs text-muted-foreground tabular-nums pt-0.5">
                                  {noTrade ? <span className="text-muted-foreground/30">—</span> : r.totalTrades}
                                </span>

                                {/* Win Rate */}
                                <span className={`text-right text-xs font-medium tabular-nums pt-0.5 ${noTrade ? "text-muted-foreground/30" : r.winRate >= 50 ? "text-emerald-400" : "text-rose-400"}`}>
                                  {noTrade ? "—" : `${r.winRate}%`}
                                </span>

                                {/* Avg P&L */}
                                <span className={`text-right text-xs tabular-nums pt-0.5 ${noTrade ? "text-muted-foreground/30" : r.avgPnlPct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                  {noTrade ? "—" : `${r.avgPnlPct > 0 ? "+" : ""}${r.avgPnlPct}%`}
                                </span>

                                {/* Total Return */}
                                <span className={`text-right text-xs font-bold tabular-nums pt-0.5 ${noTrade ? "text-muted-foreground/30" : r.totalPnlPct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                  {noTrade ? "—" : `${r.totalPnlPct > 0 ? "+" : ""}${r.totalPnlPct}%`}
                                </span>

                                {/* Calmar — number + mini bar */}
                                <div className="text-right pt-0.5">
                                  <span className={`text-xs font-bold tabular-nums ${calmarColor}`}>{noTrade ? "—" : calmarLabel}</span>
                                  {!noTrade && (
                                    <div className="mt-1 h-1 w-full rounded-full bg-muted/30 overflow-hidden">
                                      <div className={`h-full rounded-full ${calmarBarColor}`} style={{ width: `${calmarPct}%` }} />
                                    </div>
                                  )}
                                </div>

                                {/* Max Drawdown */}
                                <span className={`text-right text-xs tabular-nums pt-0.5 ${ddColor}`}>
                                  {ddLabel}
                                </span>
                              </div>
                            );
                          })}
                        </div>

                        {/* Summary footer — best by Calmar & best by raw return */}
                        <div className="bg-muted/10 px-3 py-2.5 text-[10px] text-muted-foreground border-t border-border space-y-0.5">
                          {(() => {
                            const withTrades = compareResult.results.filter(r => r.totalTrades > 0);
                            if (withTrades.length === 0) return <span>No rules triggered any trades in this period.</span>;
                            const bestCalmar  = [...withTrades].sort((a, b) => (b.calmarRatio ?? 0) - (a.calmarRatio ?? 0))[0];
                            const bestReturn  = withTrades[0]; // already sorted by totalPnlPct desc
                            const sameRule    = bestCalmar.ruleId === bestReturn.ruleId;
                            return (
                              <>
                                <p>
                                  <span className="text-violet-300 font-medium">Best risk-adjusted:</span>{" "}
                                  {bestCalmar.ruleName} — Calmar {bestCalmar.calmarRatio >= 99 ? "∞" : (bestCalmar.calmarRatio ?? 0).toFixed(2)},
                                  {" "}drawdown {Math.abs(bestCalmar.maxDrawdownPct ?? 0).toFixed(2)}%
                                </p>
                                {!sameRule && (
                                  <p>
                                    <span className="text-emerald-400 font-medium">Best raw return:</span>{" "}
                                    {bestReturn.ruleName} — {bestReturn.totalPnlPct > 0 ? "+" : ""}{bestReturn.totalPnlPct}% over {bestReturn.totalTrades} trades
                                  </p>
                                )}
                              </>
                            );
                          })()}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}

        {/* ── OPTIMIZE MODE ── */}
        {mode === "optimize" && (
          <div className="space-y-4">
            {/* Config row */}
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">Symbol</Label>
                <Input
                  placeholder={symToUse || "RELIANCE"}
                  value={optSymbol}
                  onChange={e => setOptSymbol(e.target.value.toUpperCase())}
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">Lookback</Label>
                <Select value={optLookback} onValueChange={setOptLookback}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["90","120","180","270","365"].map(v => (
                      <SelectItem key={v} value={v}>{v} days</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">Optimise by</Label>
                <Select value={optBy} onValueChange={setOptBy}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="oosCalmar">OOS Calmar (recommended)</SelectItem>
                    <SelectItem value="oosPnl">OOS P&L %</SelectItem>
                    <SelectItem value="oosWinRate">OOS Win Rate</SelectItem>
                    <SelectItem value="robustness">Robustness Score</SelectItem>
                    <SelectItem value="calmar">Overall Calmar</SelectItem>
                    <SelectItem value="pnl">Overall P&L %</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Grid legend */}
            <div className="rounded-md bg-muted/10 border border-border/40 px-3 py-2 text-[10px] text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
              <span><span className="text-foreground font-medium">SL grid:</span> none · 1.5% · 2% · 3% · 5% · 8%</span>
              <span><span className="text-foreground font-medium">TP grid:</span> none · 3% · 5% · 8% · 12% · 20%</span>
              <span><span className="text-foreground font-medium">Hold grid:</span> 5d · 10d · 15d</span>
              <span className="text-violet-400/70">= 108 combinations</span>
            </div>

            <Button
              className="w-full h-8 text-xs bg-violet-700 hover:bg-violet-600"
              onClick={() => optMutation.mutate()}
              disabled={optMutation.isPending}
            >
              {optMutation.isPending
                ? <><RefreshCw className="h-3 w-3 mr-1.5 animate-spin" /> Sweeping 108 combinations…</>
                : <><FlaskConical className="h-3 w-3 mr-1.5" /> Run Parameter Sweep on {optSymbol.trim().toUpperCase() || symToUse || "…"}</>
              }
            </Button>

            {optResult && (
              <div className="space-y-2">
                {/* Summary header */}
                <div className="flex items-center gap-2 text-[10px] text-muted-foreground flex-wrap">
                  <span className="font-mono font-semibold text-foreground">{optResult.symbol}</span>
                  <span>·</span><span>{optResult.lookbackDays}d lookback</span>
                  <span>·</span><span>{optResult.totalCombinations} combos tested</span>
                  <span>·</span><span>{optResult.candidates.length} shown</span>
                  <span>·</span><span className="text-violet-300">sorted by: {optResult.optimizeBy}</span>
                </div>

                {/* Results table */}
                <div className="rounded-lg border overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-[9px] border-collapse">
                      <thead>
                        <tr className="bg-muted/30 text-muted-foreground">
                          <th className="px-2 py-1.5 text-left font-medium whitespace-nowrap">#</th>
                          <th className="px-2 py-1.5 text-right font-medium whitespace-nowrap">SL%</th>
                          <th className="px-2 py-1.5 text-right font-medium whitespace-nowrap">TP%</th>
                          <th className="px-2 py-1.5 text-right font-medium whitespace-nowrap">Hold</th>
                          <th className="px-2 py-1.5 text-right font-medium whitespace-nowrap">Trades</th>
                          <th className="px-2 py-1.5 text-right font-medium whitespace-nowrap">Win%</th>
                          <th className="px-2 py-1.5 text-right font-medium whitespace-nowrap">P&L%</th>
                          <th className="px-2 py-1.5 text-right font-medium whitespace-nowrap text-violet-300">Calmar</th>
                          <th className="px-2 py-1.5 text-right font-medium whitespace-nowrap text-cyan-300">OOS Win%</th>
                          <th className="px-2 py-1.5 text-right font-medium whitespace-nowrap text-cyan-300">OOS P&L%</th>
                          <th className="px-2 py-1.5 text-right font-medium whitespace-nowrap text-cyan-300">OOS Cal</th>
                          <th className="px-2 py-1.5 text-right font-medium whitespace-nowrap">Rob.</th>
                          <th className="px-2 py-1.5 text-center font-medium whitespace-nowrap">Apply</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/40">
                        {optResult.candidates.map((c, i) => {
                          const isChamp = i === 0;
                          const robColor = c.robustnessScore == null ? "text-muted-foreground"
                            : c.robustnessScore >= 70 ? "text-emerald-400"
                            : c.robustnessScore >= 50 ? "text-amber-400"
                            : c.robustnessScore >= 30 ? "text-orange-400"
                            : "text-rose-400";
                          const pnlColor = (v: number | null) =>
                            v == null ? "text-muted-foreground/40" : v >= 0 ? "text-emerald-400" : "text-rose-400";

                          return (
                            <tr
                              key={i}
                              className={`hover:bg-muted/10 transition-colors ${isChamp ? "bg-emerald-950/20 border-l-2 border-l-emerald-500" : ""}`}
                            >
                              <td className="px-2 py-1.5 text-left whitespace-nowrap">
                                {isChamp ? <span className="text-[10px]">🥇</span> : <span className="text-muted-foreground/60">{i + 1}</span>}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono whitespace-nowrap text-rose-300">{c.slPct != null ? `${c.slPct}%` : "—"}</td>
                              <td className="px-2 py-1.5 text-right font-mono whitespace-nowrap text-emerald-300">{c.tpPct != null ? `${c.tpPct}%` : "—"}</td>
                              <td className="px-2 py-1.5 text-right font-mono whitespace-nowrap">{c.holdingDays}d</td>
                              <td className="px-2 py-1.5 text-right font-mono whitespace-nowrap text-muted-foreground">{c.totalTrades}</td>
                              <td className="px-2 py-1.5 text-right font-mono whitespace-nowrap">{c.winRate}%</td>
                              <td className={`px-2 py-1.5 text-right font-mono whitespace-nowrap ${pnlColor(c.totalPnlPct)}`}>{c.totalPnlPct > 0 ? "+" : ""}{c.totalPnlPct.toFixed(1)}%</td>
                              <td className="px-2 py-1.5 text-right font-mono whitespace-nowrap text-violet-300">{c.calmarRatio >= 99 ? "∞" : c.calmarRatio.toFixed(2)}</td>
                              <td className={`px-2 py-1.5 text-right font-mono whitespace-nowrap ${c.oosWinRate == null ? "text-muted-foreground/40" : ""}`}>{c.oosWinRate != null ? `${c.oosWinRate}%` : "—"}</td>
                              <td className={`px-2 py-1.5 text-right font-mono whitespace-nowrap ${pnlColor(c.oosPnlPct)}`}>{c.oosPnlPct != null ? `${c.oosPnlPct > 0 ? "+" : ""}${c.oosPnlPct.toFixed(1)}%` : "—"}</td>
                              <td className={`px-2 py-1.5 text-right font-mono whitespace-nowrap ${c.oosCalmarRatio == null ? "text-muted-foreground/40" : "text-cyan-300"}`}>{c.oosCalmarRatio != null ? (c.oosCalmarRatio >= 99 ? "∞" : c.oosCalmarRatio.toFixed(2)) : "—"}</td>
                              <td className={`px-2 py-1.5 text-right font-mono whitespace-nowrap ${robColor}`}>{c.robustnessScore != null ? `${c.robustnessScore}` : "—"}</td>
                              <td className="px-2 py-1.5 text-center">
                                <button
                                  className="rounded px-1.5 py-0.5 text-[9px] bg-violet-900/40 hover:bg-violet-700/60 text-violet-300 transition-colors whitespace-nowrap"
                                  onClick={() => {
                                    setSlPct(c.slPct != null ? String(c.slPct) : "");
                                    setTpPct(c.tpPct != null ? String(c.tpPct) : "");
                                    setHoldingDays(String(c.holdingDays));
                                    setResult(null);
                                    setMode("single");
                                  }}
                                >
                                  Apply
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Champion call-out */}
                {optResult.candidates.length > 0 && (() => {
                  const champ = optResult.candidates[0];
                  return (
                    <div className="rounded-lg border border-emerald-500/25 bg-emerald-950/10 px-3 py-2 text-[10px] flex items-start gap-2">
                      <span className="text-base leading-none">🥇</span>
                      <div>
                        <p className="font-semibold text-emerald-300">
                          Best params: SL {champ.slPct != null ? `${champ.slPct}%` : "none"} · TP {champ.tpPct != null ? `${champ.tpPct}%` : "none"} · Hold {champ.holdingDays}d
                        </p>
                        <p className="text-muted-foreground mt-0.5">
                          {champ.totalTrades}t · Win {champ.winRate}% · P&L {champ.totalPnlPct > 0 ? "+" : ""}{champ.totalPnlPct.toFixed(1)}%
                          {champ.oosPnlPct != null && <> · OOS P&L {champ.oosPnlPct > 0 ? "+" : ""}{champ.oosPnlPct.toFixed(1)}%</>}
                          {champ.robustnessScore != null && <> · Robustness {champ.robustnessScore}/100{champ.verdict ? ` — ${champ.verdict}` : ""}</>}
                        </p>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ─── Add Rule Dialog ──────────────────────────────────────────────────────────

const DEFAULT_FORM = {
  name: "",
  symbol: "",
  minVwapScore: "4",
  requireAboveVwap: true,
  requireMtfFull: false,
  requirePullback: false,
  requireMarketRegimeBull: true,
  requireBuyFlow: false,
  maxDistancePct: "",
  actionType: "BUY" as "BUY" | "SELL" | "ALERT_ONLY",
  quantityMode: "fixed" as "fixed" | "capital_pct",
  quantity: "1",
  capitalPct: "5",
  priceType: "MKT" as "MKT" | "LMT",
  product: "C" as "C" | "M",
  maxTradesPerDay: "1",
  stopLossPct: "",
  takeProfitPct: "",
};

function AddRuleDialog({ open, onClose, onSave }: {
  open: boolean;
  onClose: () => void;
  onSave: (rule: Omit<AutoTradeRule, "id" | "tradesTodayCount" | "lastTriggeredAt" | "createdAt">) => void;
}) {
  const [form, setForm] = useState(DEFAULT_FORM);
  const [riskAmount, setRiskAmount] = useState("");
  function set<K extends keyof typeof DEFAULT_FORM>(k: K, v: typeof DEFAULT_FORM[K]) {
    setForm(f => ({ ...f, [k]: v }));
  }

  const sym = form.symbol.trim().toUpperCase();
  const quoteQuery = useQuery<{ symbol: string; price: number; date: string }>({
    queryKey: ["autotrade-quote", sym],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/autotrade/quote?symbol=${encodeURIComponent(sym)}`);
      if (!r.ok) throw new Error("No price data");
      return r.json();
    },
    enabled: sym.length >= 2 && open,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  const currentPrice = quoteQuery.data?.price ?? null;
  const slPct = parseFloat(form.stopLossPct);
  const riskRs = parseFloat(riskAmount);
  const calcQty =
    currentPrice && !isNaN(slPct) && slPct > 0 && !isNaN(riskRs) && riskRs > 0
      ? Math.max(1, Math.floor(riskRs / (currentPrice * slPct / 100)))
      : null;

  const showSizer =
    form.actionType === "BUY" &&
    form.quantityMode === "fixed" &&
    sym.length >= 2 &&
    form.stopLossPct !== "";

  function handleSave() {
    if (!form.name.trim()) { toast.error("Rule name is required"); return; }

    const conditions: RuleConditions = {};
    if (form.minVwapScore) conditions.minVwapScore = parseInt(form.minVwapScore);
    if (form.requireAboveVwap) conditions.requireAboveVwap = true;
    if (form.requireMtfFull) conditions.requireMtfFull = true;
    if (form.requirePullback) conditions.requirePullback = true;
    if (form.requireMarketRegimeBull) conditions.requireMarketRegimeBull = true;
    if (form.requireBuyFlow) conditions.requireBuyFlow = true;
    if (form.maxDistancePct) conditions.maxDistancePct = parseFloat(form.maxDistancePct);

    const action: RuleAction = {
      type: form.actionType,
      priceType: form.priceType,
      product: form.product,
      quantityMode: form.quantityMode,
    };
    if (form.quantityMode === "fixed") action.quantity = parseInt(form.quantity);
    else action.capitalPct = parseFloat(form.capitalPct);

    onSave({
      name: form.name,
      symbol: form.symbol.trim() || null,
      conditions,
      action,
      enabled: true,
      maxTradesPerDay: parseInt(form.maxTradesPerDay),
      stopLossPct: form.stopLossPct ? parseFloat(form.stopLossPct) : null,
      takeProfitPct: form.takeProfitPct ? parseFloat(form.takeProfitPct) : null,
    });

    setForm(DEFAULT_FORM);
    onClose();
  }

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Zap className="h-4 w-4 text-amber-400" /> Create Auto-Trade Rule
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Name & symbol */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Rule Name *</Label>
              <Input placeholder="e.g. VWAP Bounce BUY" value={form.name} onChange={e => set("name", e.target.value)} className="h-8 text-sm" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Symbol (optional)</Label>
              <Input placeholder="Any NSE stock" value={form.symbol} onChange={e => set("symbol", e.target.value.toUpperCase())} className="h-8 text-sm font-mono" />
            </div>
          </div>

          <Separator />

          {/* Conditions */}
          <div>
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">Entry Conditions (all must be true)</p>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs">Min VWAP Score</Label>
                <Select value={form.minVwapScore} onValueChange={v => set("minVwapScore", v)}>
                  <SelectTrigger className="w-28 h-7 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">Any</SelectItem>
                    {[1,2,3,4,5,6].map(n => <SelectItem key={n} value={String(n)}>≥ {n}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              {[
                { key: "requireAboveVwap", label: "Price above VWAP" },
                { key: "requireMtfFull", label: "MTF Alignment = FULL" },
                { key: "requirePullback", label: "Pullback to VWAP setup" },
                { key: "requireMarketRegimeBull", label: "Market Regime = BULL (Nifty 50 > 20EMA)" },
                { key: "requireBuyFlow", label: "Buying order flow dominates" },
              ].map(({ key, label }) => (
                <div key={key} className="flex items-center justify-between">
                  <Label className="text-xs text-muted-foreground">{label}</Label>
                  <Switch
                    checked={form[key as keyof typeof DEFAULT_FORM] as boolean}
                    onCheckedChange={v => set(key as keyof typeof DEFAULT_FORM, v as any)}
                  />
                </div>
              ))}
              <div className="flex items-center justify-between">
                <Label className="text-xs text-muted-foreground">Max % from VWAP</Label>
                <Input
                  placeholder="e.g. 1.5"
                  value={form.maxDistancePct}
                  onChange={e => set("maxDistancePct", e.target.value)}
                  className="w-28 h-7 text-xs text-right"
                />
              </div>
            </div>
          </div>

          <Separator />

          {/* Action */}
          <div>
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">Order Action</p>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs">Action Type</Label>
                <Select value={form.actionType} onValueChange={v => set("actionType", v as any)}>
                  <SelectTrigger className="w-36 h-7 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="BUY">BUY (long)</SelectItem>
                    <SelectItem value="SELL">SELL (exit/short)</SelectItem>
                    <SelectItem value="ALERT_ONLY">Alert only (no order)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {form.actionType !== "ALERT_ONLY" && (
                <>
                  <div className="flex items-center justify-between">
                    <Label className="text-xs">Quantity Mode</Label>
                    <Select value={form.quantityMode} onValueChange={v => set("quantityMode", v as any)}>
                      <SelectTrigger className="w-36 h-7 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="fixed">Fixed shares</SelectItem>
                        <SelectItem value="capital_pct">% of capital</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {form.quantityMode === "fixed" ? (
                    <>
                      <div className="flex items-center justify-between">
                        <Label className="text-xs text-muted-foreground">Shares to buy</Label>
                        <Input value={form.quantity} onChange={e => set("quantity", e.target.value)} className="w-28 h-7 text-xs text-right" type="number" min="1" />
                      </div>
                      {showSizer && (
                        <div className="rounded-lg border border-blue-500/20 bg-blue-950/10 p-2.5 space-y-2">
                          <p className="text-[10px] font-semibold text-blue-300/80 uppercase tracking-wide">Position Sizing Calculator</p>
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex-1">
                              <p className="text-[10px] text-muted-foreground mb-0.5">Current price</p>
                              <p className="text-xs font-mono font-semibold">
                                {quoteQuery.isLoading
                                  ? <span className="text-muted-foreground/60 animate-pulse">fetching…</span>
                                  : currentPrice
                                    ? <>₹{currentPrice.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</>
                                    : <span className="text-muted-foreground/60">—</span>
                                }
                              </p>
                            </div>
                            <div className="flex-1">
                              <p className="text-[10px] text-muted-foreground mb-0.5">Risk per trade (₹)</p>
                              <Input
                                placeholder="e.g. 500"
                                value={riskAmount}
                                onChange={e => setRiskAmount(e.target.value)}
                                className="h-7 text-xs text-right w-full"
                                type="number"
                                min="1"
                              />
                            </div>
                          </div>
                          {calcQty !== null && currentPrice && (
                            <div className="flex items-center justify-between gap-2 pt-1 border-t border-blue-500/10">
                              <div>
                                <p className="text-[10px] text-muted-foreground">Suggested qty</p>
                                <p className="text-sm font-bold text-blue-300">
                                  {calcQty} <span className="text-[10px] font-normal text-muted-foreground">shares</span>
                                </p>
                                <p className="text-[10px] text-muted-foreground/70 font-mono">
                                  ₹{(calcQty * currentPrice).toLocaleString("en-IN", { maximumFractionDigits: 0 })} invested · ₹{riskAmount} max loss
                                </p>
                              </div>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs border-blue-500/40 text-blue-300 hover:bg-blue-950/40"
                                onClick={() => set("quantity", String(calcQty))}
                              >
                                Apply
                              </Button>
                            </div>
                          )}
                          {!calcQty && riskAmount && currentPrice && (
                            <p className="text-[10px] text-muted-foreground/60">Enter a risk amount above to calculate qty</p>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="flex items-center justify-between">
                      <Label className="text-xs text-muted-foreground">% of available capital</Label>
                      <Input value={form.capitalPct} onChange={e => set("capitalPct", e.target.value)} className="w-28 h-7 text-xs text-right" type="number" min="0.5" max="100" step="0.5" />
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <Label className="text-xs">Order Type</Label>
                    <Select value={form.priceType} onValueChange={v => set("priceType", v as any)}>
                      <SelectTrigger className="w-36 h-7 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="MKT">Market (MKT)</SelectItem>
                        <SelectItem value="LMT">Limit (LMT)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex items-center justify-between">
                    <Label className="text-xs">Product</Label>
                    <Select value={form.product} onValueChange={v => set("product", v as any)}>
                      <SelectTrigger className="w-36 h-7 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="C">CNC – Delivery</SelectItem>
                        <SelectItem value="M">MIS – Intraday</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </>
              )}
              <div className="flex items-center justify-between">
                <Label className="text-xs">Max trades per day</Label>
                <Input value={form.maxTradesPerDay} onChange={e => set("maxTradesPerDay", e.target.value)} className="w-28 h-7 text-xs text-right" type="number" min="1" max="10" />
              </div>
            </div>
          </div>

          <Separator />

          {/* Exit Rules */}
          <div>
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">Auto-Exit (Stop Loss / Take Profit)</p>
            <p className="text-[10px] text-muted-foreground mb-3">
              Engine checks every 5 min. If triggered, automatically places a SELL to close the position.
            </p>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <div>
                  <Label className="text-xs text-rose-400">Stop Loss %</Label>
                  <p className="text-[10px] text-muted-foreground">Exit if position falls by this %</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Input
                    placeholder="e.g. 2"
                    value={form.stopLossPct}
                    onChange={e => set("stopLossPct", e.target.value)}
                    className="w-24 h-7 text-xs text-right"
                    type="number"
                    min="0.1"
                    max="50"
                    step="0.5"
                  />
                  <span className="text-xs text-muted-foreground">%</span>
                </div>
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <Label className="text-xs text-emerald-400">Take Profit %</Label>
                  <p className="text-[10px] text-muted-foreground">Exit if position gains by this %</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Input
                    placeholder="e.g. 4"
                    value={form.takeProfitPct}
                    onChange={e => set("takeProfitPct", e.target.value)}
                    className="w-24 h-7 text-xs text-right"
                    type="number"
                    min="0.1"
                    max="200"
                    step="0.5"
                  />
                  <span className="text-xs text-muted-foreground">%</span>
                </div>
              </div>
            </div>
          </div>

          {/* Disclaimer */}
          <div className="flex gap-2 rounded-lg border border-amber-500/20 bg-amber-950/10 p-2.5 text-[10px] text-amber-300/80">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-400" />
            <span>
              Auto-trading places real orders through your Shoonya broker account. Ensure Shoonya credentials are configured in Settings and you understand the risks before enabling this rule.
            </span>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} className="bg-emerald-600 hover:bg-emerald-500">
            <Zap className="h-4 w-4 mr-1" /> Create Rule
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Log item ─────────────────────────────────────────────────────────────────

function LogItem({ log }: { log: AutoTradeLog }) {
  const sc = statusColor(log.status);
  return (
    <div className="flex items-start gap-3 py-2.5 border-b border-border/30 last:border-0">
      <div className={`mt-0.5 rounded px-1.5 py-0.5 text-[9px] font-bold border shrink-0 ${sc}`}>
        {log.status.replace("_", " ")}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-semibold font-mono">{log.symbol}</span>
          <span className={`text-[10px] font-bold ${log.action === "BUY" ? "text-emerald-400" : log.action === "SELL" ? "text-rose-400" : "text-blue-400"}`}>{log.action}</span>
          {log.quantity && <span className="text-[10px] text-muted-foreground">{log.quantity} shares</span>}
          {log.orderId && <span className="text-[10px] font-mono text-muted-foreground/60">#{log.orderId}</span>}
        </div>
        <p className="text-[10px] text-muted-foreground mt-0.5 truncate">{log.triggerReason}</p>
        {log.error && <p className="text-[10px] text-rose-400 mt-0.5">{log.error}</p>}
      </div>
      <span className="text-[9px] text-muted-foreground/60 shrink-0">{timeAgo(log.createdAt)}</span>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function AutoTrade() {
  const qc = useQueryClient();
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [triggerTarget, setTriggerTarget] = useState<{ ruleId: number; symbol: string } | null>(null);
  const { permission: notifPermission, request: requestNotifPermission } = useNotificationPermission();

  const { data: rulesData, isLoading: rulesLoading } = useQuery<{ rules: AutoTradeRule[] }>({
    queryKey: ["autotrade-rules"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/autotrade/rules`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    staleTime: 30_000,
  });

  const { data: logsData, isLoading: logsLoading } = useQuery<{ logs: AutoTradeLog[] }>({
    queryKey: ["autotrade-logs"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/autotrade/logs`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

  const { data: schedulerData, refetch: refetchScheduler } = useQuery<SchedulerStatus>({
    queryKey: ["autotrade-scheduler-status"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/autotrade/scheduler-status`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    refetchInterval: 30_000,
    staleTime: 15_000,
  });

  const { data: pnlData, isLoading: pnlLoading, refetch: refetchPnl } = useQuery<DailyPnl>({
    queryKey: ["autotrade-daily-pnl"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/autotrade/daily-pnl`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    refetchInterval: 5 * 60 * 1000,
    staleTime: 2 * 60 * 1000,
  });

  const { data: weeklyData, isLoading: weeklyLoading } = useQuery<{ days: WeeklyPnlDay[] }>({
    queryKey: ["autotrade-weekly-pnl"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/autotrade/weekly-pnl`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    refetchInterval: 10 * 60 * 1000,
    staleTime: 5 * 60 * 1000,
  });

  const { data: perfData, isLoading: perfLoading } = useQuery<{ rules: RulePerf[] }>({
    queryKey: ["autotrade-rule-performance"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/autotrade/rule-performance`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    refetchInterval: 15 * 60 * 1000,
    staleTime: 5 * 60 * 1000,
  });

  const checkNowMutation = useMutation({
    mutationFn: async () => {
      const r = await fetch(`${BASE}/api/autotrade/check-now`, { method: "POST" });
      if (!r.ok) throw new Error("Check failed");
      return r.json();
    },
    onSuccess: data => {
      toast.success(`Scheduler check complete — ${data.schedulerStatus?.lastCheckResults?.triggersFired ?? 0} triggers fired`);
      qc.invalidateQueries({ queryKey: ["autotrade-logs"] });
      qc.invalidateQueries({ queryKey: ["autotrade-rules"] });
      qc.invalidateQueries({ queryKey: ["autotrade-daily-pnl"] });
      refetchScheduler();
    },
    onError: () => toast.error("Manual check failed"),
  });

  const createMutation = useMutation({
    mutationFn: async (body: object) => {
      const r = await fetch(`${BASE}/api/autotrade/rules`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error("Failed to create rule");
      return r.json();
    },
    onSuccess: () => { toast.success("Auto-trade rule created"); qc.invalidateQueries({ queryKey: ["autotrade-rules"] }); },
    onError: () => toast.error("Failed to create rule"),
  });

  const toggleMutation = useMutation({
    mutationFn: async ({ id, enabled }: { id: number; enabled: boolean }) => {
      const r = await fetch(`${BASE}/api/autotrade/rules/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    onSuccess: (_, { enabled }) => {
      toast.success(enabled ? "Rule enabled" : "Rule paused");
      qc.invalidateQueries({ queryKey: ["autotrade-rules"] });
    },
    onError: () => toast.error("Failed to update rule"),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      const r = await fetch(`${BASE}/api/autotrade/rules/${id}`, { method: "DELETE" });
      if (!r.ok) throw new Error("Failed");
    },
    onSuccess: () => { toast.success("Rule deleted"); qc.invalidateQueries({ queryKey: ["autotrade-rules"] }); },
    onError: () => toast.error("Failed to delete rule"),
  });

  const triggerMutation = useMutation({
    mutationFn: async ({ ruleId, symbol }: { ruleId: number; symbol: string }) => {
      const r = await fetch(`${BASE}/api/autotrade/rules/${ruleId}/trigger`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol }),
      });
      if (!r.ok) throw new Error("Trigger failed");
      return r.json();
    },
    onSuccess: result => {
      if (result.ok) {
        toast.success(result.dryRun ? "Alert triggered (dry run)" : `Order placed! ID: ${result.orderId ?? "N/A"}`);
      } else {
        toast.error(`Trigger failed: ${result.error}`);
      }
      qc.invalidateQueries({ queryKey: ["autotrade-logs"] });
      qc.invalidateQueries({ queryKey: ["autotrade-rules"] });
    },
    onError: () => toast.error("Trigger request failed"),
  });

  const rules = rulesData?.rules ?? [];
  const logs = logsData?.logs ?? [];
  const enabledCount = rules.filter(r => r.enabled).length;
  const todayTriggers = logs.filter(l => {
    const d = new Date(l.createdAt);
    const now = new Date();
    return d.toDateString() === now.toDateString();
  }).length;

  const [exporting, setExporting] = useState(false);
  const handleExportCsv = async (days: number) => {
    setExporting(true);
    try {
      const r = await fetch(`${BASE}/api/autotrade/export-csv?days=${days}`);
      if (!r.ok) throw new Error("Export failed");
      const blob = await r.blob();
      const disposition = r.headers.get("Content-Disposition") ?? "";
      const match = disposition.match(/filename="([^"]+)"/);
      const filename = match ? match[1] : `autotrade_journal_${days}d.csv`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Downloaded ${filename}`);
    } catch {
      toast.error("Export failed — no orders to download");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
            <Zap className="h-7 w-7 text-amber-400" /> Auto Trade
          </h1>
          <p className="text-muted-foreground mt-1">Configure rules that automatically place orders when conditions are met</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-md border border-border/60 overflow-hidden text-xs">
            <span className="px-2.5 py-1.5 text-muted-foreground bg-muted/30 border-r border-border/40 flex items-center gap-1.5">
              <Download className="h-3.5 w-3.5" />
              Export
            </span>
            {([30, 90] as const).map(d => (
              <button
                key={d}
                disabled={exporting}
                onClick={() => handleExportCsv(d)}
                className="px-2.5 py-1.5 hover:bg-muted/40 transition-colors border-r border-border/40 last:border-r-0 disabled:opacity-50 tabular-nums"
              >
                {d}d
              </button>
            ))}
          </div>
          <Button onClick={() => setShowAddDialog(true)} className="bg-emerald-600 hover:bg-emerald-500">
            <Plus className="h-4 w-4 mr-1" /> New Rule
          </Button>
        </div>
      </div>

      {/* Status bar */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: "Total Rules", value: rules.length, icon: BarChart3, color: "text-foreground" },
          { label: "Active Rules", value: enabledCount, icon: Zap, color: "text-emerald-400" },
          { label: "Today's Triggers", value: todayTriggers, icon: Activity, color: "text-amber-400" },
          { label: "Logs (last 50)", value: logs.length, icon: Clock, color: "text-blue-400" },
        ].map(stat => (
          <Card key={stat.label}>
            <CardContent className="p-4 flex items-center gap-3">
              <stat.icon className={`h-5 w-5 shrink-0 ${stat.color}`} />
              <div>
                <p className="text-xs text-muted-foreground">{stat.label}</p>
                <p className="text-xl font-bold">{stat.value}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Rule performance breakdown */}
      <RulePerformanceTable rules={perfData?.rules} isLoading={perfLoading} />

      {/* Weekly P&L trend chart */}
      <WeeklyPnlChart days={weeklyData?.days} isLoading={weeklyLoading} />

      {/* Daily P&L summary */}
      <DailyPnlCard
        data={pnlData}
        isLoading={pnlLoading}
        onRefresh={() => refetchPnl()}
      />

      {/* Scheduler status */}
      <SchedulerStatusCard
        status={schedulerData}
        onCheckNow={() => checkNowMutation.mutate()}
        isChecking={checkNowMutation.isPending}
      />

      {/* Notification permission banner */}
      {notifPermission === "default" && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-500/20 bg-amber-950/10 px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <BellRing className="h-4 w-4 shrink-0 text-amber-400 animate-pulse" />
            <div className="text-xs">
              <span className="font-semibold text-amber-300">Enable push notifications</span>
              <span className="text-amber-300/70"> — get an instant browser alert every time a rule fires an order or triggers an alert, even when this tab is in the background.</span>
            </div>
          </div>
          <Button
            size="sm"
            className="shrink-0 h-7 text-xs bg-amber-600 hover:bg-amber-500 text-white"
            onClick={requestNotifPermission}
          >
            <Bell className="h-3.5 w-3.5 mr-1" /> Enable
          </Button>
        </div>
      )}

      {notifPermission === "granted" && (
        <div className="flex items-center gap-2.5 rounded-lg border border-emerald-500/15 bg-emerald-950/10 px-4 py-2.5">
          <Bell className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <p className="text-xs text-emerald-300/80">
            <span className="font-semibold text-emerald-300">Push notifications enabled.</span>
            {" "}You'll receive an instant browser alert whenever a rule fires — even if the tab is in the background.
          </p>
        </div>
      )}

      {notifPermission === "denied" && (
        <div className="flex items-center gap-2.5 rounded-lg border border-muted/20 bg-muted/10 px-4 py-2.5">
          <BellOff className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
          <p className="text-xs text-muted-foreground/60">
            Desktop notifications are blocked. To enable them, click the lock icon in your browser's address bar and allow notifications for this site.
          </p>
        </div>
      )}

      {/* Warning */}
      <div className="flex gap-2 rounded-lg border border-rose-500/20 bg-rose-950/10 p-3 text-xs text-rose-300/80">
        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-400" />
        <div>
          <strong>Auto-trading places real orders.</strong> Make sure your Shoonya broker credentials are configured in Settings. The scheduler automatically evaluates all enabled rules against the VWAP scan every 5 minutes during market hours (9:15–15:30 IST).
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        {/* Rules panel */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">Rules ({rules.length})</h2>
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => qc.invalidateQueries({ queryKey: ["autotrade-rules"] })}>
              <RefreshCw className="h-3 w-3 mr-1" /> Refresh
            </Button>
          </div>

          {rulesLoading ? (
            Array.from({ length: 2 }).map((_, i) => <Skeleton key={i} className="h-28 w-full" />)
          ) : rules.length === 0 ? (
            <Card className="border-dashed">
              <CardContent className="p-8 text-center">
                <Zap className="h-8 w-8 text-muted-foreground/30 mx-auto mb-3" />
                <p className="text-sm text-muted-foreground">No rules yet</p>
                <p className="text-xs text-muted-foreground/60 mt-1">Create your first auto-trade rule to get started</p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-4"
                  onClick={() => setShowAddDialog(true)}
                >
                  <Plus className="h-3 w-3 mr-1" /> Create Rule
                </Button>
              </CardContent>
            </Card>
          ) : (
            rules.map(rule => (
              <RuleCard
                key={rule.id}
                rule={rule}
                onToggle={(id, enabled) => toggleMutation.mutate({ id, enabled })}
                onDelete={id => deleteMutation.mutate(id)}
                onTrigger={id => {
                  const r = rules.find(r => r.id === id);
                  const sym = r?.symbol ?? "";
                  if (sym) {
                    triggerMutation.mutate({ ruleId: id, symbol: sym });
                  } else {
                    setTriggerTarget({ ruleId: id, symbol: "" });
                  }
                }}
              />
            ))
          )}

          {/* Example rules hint */}
          {rules.length === 0 && (
            <Card className="border-border/30 bg-muted/10">
              <CardHeader className="pb-2">
                <CardTitle className="text-xs flex items-center gap-1.5">
                  <Info className="h-3.5 w-3.5 text-blue-400" /> Example Rules to Get Started
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {[
                  { name: "VWAP Pullback BUY", cond: "Score ≥ 4, Above VWAP, Bull Regime", action: "BUY 10 shares MKT CNC" },
                  { name: "Alert any breakout", cond: "MTF FULL, Pullback to VWAP", action: "Alert Only (no order)" },
                  { name: "RELIANCE momentum", cond: "Score ≥ 3, Buy Flow", action: "BUY 5% capital MKT MIS" },
                ].map(ex => (
                  <div key={ex.name} className="flex gap-2 text-[10px] p-2 rounded bg-muted/20 border border-border/40">
                    <div className="flex-1">
                      <p className="font-semibold text-foreground">{ex.name}</p>
                      <p className="text-muted-foreground">{ex.cond}</p>
                    </div>
                    <div className="text-right text-muted-foreground/70">{ex.action}</div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>

        {/* Backtest panel */}
        <BacktestPanel rules={rules} />

        {/* Activity log */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">Activity Log</h2>
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => qc.invalidateQueries({ queryKey: ["autotrade-logs"] })}>
              <RefreshCw className="h-3 w-3 mr-1" /> Refresh
            </Button>
          </div>

          <Card>
            <CardContent className="p-3">
              {logsLoading ? (
                Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-10 w-full mb-2" />)
              ) : logs.length === 0 ? (
                <div className="py-8 text-center">
                  <Clock className="h-8 w-8 text-muted-foreground/30 mx-auto mb-2" />
                  <p className="text-xs text-muted-foreground">No activity yet</p>
                  <p className="text-[11px] text-muted-foreground/60 mt-1">Triggers and orders will appear here</p>
                </div>
              ) : (
                <div>
                  {logs.map(log => <LogItem key={log.id} log={log} />)}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Add rule dialog */}
      <AddRuleDialog
        open={showAddDialog}
        onClose={() => setShowAddDialog(false)}
        onSave={rule => createMutation.mutate(rule)}
      />

      {/* Symbol input dialog for any-symbol rules */}
      <Dialog open={!!triggerTarget} onOpenChange={() => setTriggerTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Enter Symbol to Trigger</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Label className="text-xs">NSE Symbol</Label>
            <Input
              placeholder="e.g. RELIANCE"
              value={triggerTarget?.symbol ?? ""}
              onChange={e => setTriggerTarget(t => t ? { ...t, symbol: e.target.value.toUpperCase() } : t)}
              className="font-mono"
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setTriggerTarget(null)}>Cancel</Button>
            <Button
              className="bg-amber-600 hover:bg-amber-500"
              onClick={() => {
                if (!triggerTarget?.symbol) { toast.error("Enter a symbol"); return; }
                triggerMutation.mutate(triggerTarget);
                setTriggerTarget(null);
              }}
            >
              <Play className="h-4 w-4 mr-1" /> Trigger
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
