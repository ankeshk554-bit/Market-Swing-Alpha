import React, { useState, useEffect, useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import {
  RefreshCw, WifiOff, X, CheckCircle2, Clock, AlertTriangle,
  Ban, Search, ChevronDown, ChevronUp, Loader2, BookOpen,
  TrendingUp, TrendingDown, Activity,
} from "lucide-react";
import { Link } from "wouter";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const REFRESH_INTERVAL_MS = 15_000;

// ─── Shoonya order shape ──────────────────────────────────────────────────────

interface RawOrder {
  norenordno: string;       // order number
  tsym: string;             // trading symbol
  exch: string;             // exchange
  trantype: "B" | "S";     // B=buy S=sell
  qty: string;              // total qty
  prc: string;              // price
  trgprc?: string;          // trigger price
  prctyp: string;           // LMT / MKT / SL-LMT / SL-MKT
  prd: string;              // C=CNC M=MIS H=NRML
  status: string;           // PENDING/OPEN/COMPLETE/REJECTED/CANCELLED/etc
  fillshares?: string;      // filled qty
  avgprc?: string;          // avg fill price
  rejreason?: string;       // rejection reason
  norentm?: string;         // order placed time
  exchtm?: string;          // exchange timestamp
  remarks?: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function parseN(s: string | undefined) {
  if (!s) return null;
  const v = parseFloat(s);
  return isNaN(v) ? null : v;
}

function fmtPrice(v: number | null) {
  if (v == null || v === 0) return "—";
  return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function productLabel(prd: string) {
  return prd === "C" ? "CNC" : prd === "M" ? "MIS" : prd === "H" ? "NRML" : prd;
}

function priceTypeLabel(pt: string) {
  return pt === "LMT" ? "Limit" : pt === "MKT" ? "Market" : pt === "SL-LMT" ? "SL-Limit" : pt === "SL-MKT" ? "SL-Mkt" : pt;
}

function parseOrderTime(s: string | undefined): Date | null {
  if (!s) return null;
  // Shoonya format: "DD-MM-YYYY HH:MM:SS"
  const m = s.match(/(\d{2})-(\d{2})-(\d{4})\s+(\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  return new Date(`${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:${m[6]}`);
}

function fmtTime(s: string | undefined) {
  const d = parseOrderTime(s);
  if (!d) return s ?? "—";
  return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

// ─── Status badge ─────────────────────────────────────────────────────────────

type OrderStatus = "OPEN" | "COMPLETE" | "REJECTED" | "CANCELLED" | "PENDING" | "TRIGGER_PENDING" | "CANCEL_PENDING" | string;

function StatusBadge({ status }: { status: OrderStatus }) {
  const cfg: Record<string, { label: string; className: string; icon: React.ReactNode }> = {
    OPEN:             { label: "Open",        className: "border-blue-500/40 text-blue-400 bg-blue-950/30",     icon: <Clock className="h-2.5 w-2.5" /> },
    PENDING:          { label: "Pending",     className: "border-amber-500/40 text-amber-400 bg-amber-950/30", icon: <Clock className="h-2.5 w-2.5" /> },
    TRIGGER_PENDING:  { label: "Trig. Wait",  className: "border-purple-500/40 text-purple-400 bg-purple-950/30", icon: <Activity className="h-2.5 w-2.5" /> },
    COMPLETE:         { label: "Filled",      className: "border-emerald-500/40 text-emerald-400 bg-emerald-950/30", icon: <CheckCircle2 className="h-2.5 w-2.5" /> },
    REJECTED:         { label: "Rejected",    className: "border-rose-500/40 text-rose-400 bg-rose-950/30",   icon: <AlertTriangle className="h-2.5 w-2.5" /> },
    CANCELLED:        { label: "Cancelled",   className: "border-muted-foreground/40 text-muted-foreground bg-muted/20", icon: <Ban className="h-2.5 w-2.5" /> },
    CANCEL_PENDING:   { label: "Cancelling",  className: "border-orange-500/40 text-orange-400 bg-orange-950/30", icon: <Loader2 className="h-2.5 w-2.5 animate-spin" /> },
  };
  const s = cfg[status] ?? { label: status, className: "border-muted-foreground/40 text-muted-foreground bg-muted/20", icon: null };
  return (
    <Badge variant="outline" className={`text-[10px] px-1.5 gap-1 flex items-center w-fit ${s.className}`}>
      {s.icon}{s.label}
    </Badge>
  );
}

// ─── Countdown ring ───────────────────────────────────────────────────────────

function RefreshCountdown({ nextAt }: { nextAt: number }) {
  const [remaining, setRemaining] = useState(REFRESH_INTERVAL_MS);
  useEffect(() => {
    const tick = setInterval(() => setRemaining(Math.max(0, nextAt - Date.now())), 100);
    return () => clearInterval(tick);
  }, [nextAt]);
  const pct = 1 - remaining / REFRESH_INTERVAL_MS;
  const r = 8, circ = 2 * Math.PI * r;
  return (
    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <svg width="22" height="22" viewBox="0 0 22 22" className="-rotate-90">
        <circle cx="11" cy="11" r={r} fill="none" stroke="currentColor" strokeWidth="2.5" className="opacity-20" />
        <circle cx="11" cy="11" r={r} fill="none" stroke="currentColor" strokeWidth="2.5"
          strokeDasharray={circ} strokeDashoffset={circ * (1 - pct)}
          strokeLinecap="round" className="text-primary transition-all duration-100" />
      </svg>
      <span>{(remaining / 1000).toFixed(0)}s</span>
    </div>
  );
}

// ─── Expandable row detail ────────────────────────────────────────────────────

function OrderRowDetail({ order }: { order: RawOrder }) {
  const sym = order.tsym.replace(/-EQ$/, "");
  const filled = parseN(order.fillshares) ?? 0;
  const qty    = parseN(order.qty) ?? 0;
  const fillPct = qty > 0 ? (filled / qty) * 100 : 0;
  return (
    <TableRow className="bg-muted/10 border-0">
      <TableCell colSpan={10} className="py-3 px-6">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
          <div>
            <p className="text-muted-foreground mb-0.5">Exchange Order ID</p>
            <p className="font-mono">{order.norenordno}</p>
          </div>
          {order.avgprc && parseN(order.avgprc) !== 0 && (
            <div>
              <p className="text-muted-foreground mb-0.5">Avg Fill Price</p>
              <p className="font-mono text-emerald-400">{fmtPrice(parseN(order.avgprc))}</p>
            </div>
          )}
          {order.trgprc && parseN(order.trgprc) !== 0 && (
            <div>
              <p className="text-muted-foreground mb-0.5">Trigger Price</p>
              <p className="font-mono">{fmtPrice(parseN(order.trgprc))}</p>
            </div>
          )}
          <div>
            <p className="text-muted-foreground mb-0.5">Fill Progress</p>
            <div className="flex items-center gap-2">
              <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
                <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${fillPct}%` }} />
              </div>
              <span className="font-mono text-[10px]">{filled}/{qty}</span>
            </div>
          </div>
          <div>
            <p className="text-muted-foreground mb-0.5">Exchange Time</p>
            <p className="font-mono">{fmtTime(order.exchtm ?? order.norentm)}</p>
          </div>
          {order.remarks && (
            <div>
              <p className="text-muted-foreground mb-0.5">Remarks</p>
              <p>{order.remarks}</p>
            </div>
          )}
          {order.rejreason && (
            <div className="col-span-2">
              <p className="text-muted-foreground mb-0.5">Rejection Reason</p>
              <p className="text-rose-400">{order.rejreason}</p>
            </div>
          )}
          <div>
            <p className="text-muted-foreground mb-0.5">Stock Detail</p>
            <Link href={`/stocks/${sym}`} className="text-primary hover:underline text-[11px]">
              View {sym} →
            </Link>
          </div>
        </div>
      </TableCell>
    </TableRow>
  );
}

// ─── Tab type ─────────────────────────────────────────────────────────────────

type TabKey = "all" | "pending" | "executed" | "failed";

const PENDING_STATUSES  = new Set(["OPEN", "PENDING", "TRIGGER_PENDING", "CANCEL_PENDING"]);
const EXECUTED_STATUSES = new Set(["COMPLETE"]);
const FAILED_STATUSES   = new Set(["REJECTED", "CANCELLED"]);

// ─── Main ─────────────────────────────────────────────────────────────────────

export default function Orders() {
  const qc = useQueryClient();
  const [tab, setTab]               = useState<TabKey>("all");
  const [search, setSearch]         = useState("");
  const [expandedRow, setExpandedRow] = useState<string | null>(null);
  const [nextRefreshAt, setNextRefreshAt] = useState(Date.now() + REFRESH_INTERVAL_MS);
  const [cancelTarget, setCancelTarget] = useState<RawOrder | null>(null);

  // Connection status
  const { data: liveStatus } = useQuery<{ connected: boolean; userId: string | null }>({
    queryKey: ["live-status"],
    queryFn: async () => { const r = await fetch(`${BASE}/api/live/status`); return r.json(); },
    refetchInterval: 30_000,
    staleTime: 10_000,
  });
  const isConnected = !!(liveStatus?.connected);

  // Order book
  const { data, isLoading, dataUpdatedAt, refetch } = useQuery<{ orders: RawOrder[] }>({
    queryKey: ["live-orders"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/live/orders`);
      if (!r.ok) throw new Error("Failed to fetch orders");
      return r.json();
    },
    enabled: isConnected,
    refetchInterval: REFRESH_INTERVAL_MS,
    staleTime: 12_000,
  });

  useEffect(() => {
    if (dataUpdatedAt) setNextRefreshAt(dataUpdatedAt + REFRESH_INTERVAL_MS);
  }, [dataUpdatedAt]);

  // Cancel mutation
  const cancelMutation = useMutation({
    mutationFn: async (orderId: string) => {
      const r = await fetch(`${BASE}/api/live/order/${orderId}`, { method: "DELETE" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Cancel failed");
      return d;
    },
    onSuccess: (_, orderId) => {
      const sym = cancelTarget?.tsym.replace(/-EQ$/, "") ?? orderId;
      toast.success(`${sym} order cancelled`);
      setCancelTarget(null);
      setTimeout(() => qc.invalidateQueries({ queryKey: ["live-orders"] }), 1500);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const handleRefresh = useCallback(() => {
    refetch();
    setNextRefreshAt(Date.now() + REFRESH_INTERVAL_MS);
  }, [refetch]);

  const allOrders: RawOrder[] = (data?.orders ?? [])
    .sort((a, b) => {
      const da = parseOrderTime(a.norentm)?.getTime() ?? 0;
      const db = parseOrderTime(b.norentm)?.getTime() ?? 0;
      return db - da;
    });

  // Counts for tabs
  const pendingCount  = allOrders.filter(o => PENDING_STATUSES.has(o.status)).length;
  const executedCount = allOrders.filter(o => EXECUTED_STATUSES.has(o.status)).length;
  const failedCount   = allOrders.filter(o => FAILED_STATUSES.has(o.status)).length;

  const filtered = allOrders.filter(o => {
    const matchTab = tab === "all"
      ? true
      : tab === "pending"   ? PENDING_STATUSES.has(o.status)
      : tab === "executed"  ? EXECUTED_STATUSES.has(o.status)
      : FAILED_STATUSES.has(o.status);
    const sym = o.tsym.replace(/-EQ$/, "");
    const matchSearch = !search || sym.toLowerCase().includes(search.toLowerCase()) || o.norenordno.includes(search);
    return matchTab && matchSearch;
  });

  // Stats
  const totalValue = allOrders
    .filter(o => EXECUTED_STATUSES.has(o.status))
    .reduce((s, o) => {
      const qty  = parseN(o.qty) ?? 0;
      const prc  = parseN(o.avgprc) ?? parseN(o.prc) ?? 0;
      return s + qty * prc;
    }, 0);

  const buyOrders  = allOrders.filter(o => o.trantype === "B" && EXECUTED_STATUSES.has(o.status)).length;
  const sellOrders = allOrders.filter(o => o.trantype === "S" && EXECUTED_STATUSES.has(o.status)).length;

  // ── Not connected ──────────────────────────────────────────────────────────
  if (!isConnected) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Order Book</h1>
          <p className="text-muted-foreground mt-1">Today's orders, fills, and cancellations</p>
        </div>
        <Card className="py-16">
          <CardContent className="flex flex-col items-center gap-4 text-center">
            <WifiOff className="h-12 w-12 text-muted-foreground/40" />
            <div>
              <p className="font-semibold text-lg">Shoonya not connected</p>
              <p className="text-sm text-muted-foreground mt-1 max-w-sm">
                Add your Shoonya credentials as environment secrets to view your live order book.
              </p>
            </div>
            <div className="mt-2 bg-muted/30 rounded-lg p-4 text-left text-xs text-muted-foreground space-y-1 max-w-sm">
              <p className="font-semibold text-foreground mb-2">Required secrets:</p>
              {["SHOONYA_USER_ID","SHOONYA_PASSWORD","SHOONYA_VENDOR_CODE","SHOONYA_APP_KEY","SHOONYA_TOTP_KEY"].map(s => (
                <div key={s} className="font-mono">{s}</div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ── Main render ────────────────────────────────────────────────────────────
  return (
    <div className="space-y-6 pb-20">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Order Book</h1>
          <div className="flex items-center gap-2 mt-1">
            <p className="text-muted-foreground text-sm">Today's orders — {liveStatus?.userId}</p>
            <span className="flex items-center gap-1 text-[10px] font-bold text-emerald-400 bg-emerald-950/50 border border-emerald-500/30 px-1.5 py-0.5 rounded-full">
              <span className="animate-pulse h-1.5 w-1.5 bg-emerald-400 rounded-full inline-block" />
              LIVE
            </span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {dataUpdatedAt > 0 && <RefreshCountdown nextAt={nextRefreshAt} />}
          <Button variant="ghost" size="sm" className="h-8 px-2 gap-1.5" onClick={handleRefresh} disabled={isLoading}>
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: "Total Orders",  value: allOrders.length,  sub: "placed today",          color: "text-blue-400",    icon: BookOpen },
          { label: "Pending",       value: pendingCount,       sub: "awaiting fill",          color: "text-amber-400",   icon: Clock },
          { label: "Executed",      value: executedCount,      sub: `${buyOrders}B / ${sellOrders}S`, color: "text-emerald-400", icon: CheckCircle2 },
          { label: "Cancelled / Rejected", value: failedCount, sub: "not filled",            color: "text-rose-400",    icon: Ban },
        ].map(card => (
          <Card key={card.label} className="py-3 px-4">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <card.icon className="h-3 w-3" />{card.label}
            </div>
            <div className={`text-2xl font-bold font-mono mt-1 ${card.color}`}>{card.value}</div>
            <div className="text-[10px] text-muted-foreground/60 mt-0.5">{card.sub}</div>
          </Card>
        ))}
      </div>

      {/* Executed value callout */}
      {totalValue > 0 && (
        <div className="bg-emerald-950/30 border border-emerald-500/20 rounded-lg px-4 py-3 flex items-center justify-between">
          <span className="text-sm text-muted-foreground">Total executed value today</span>
          <span className="font-mono font-bold text-emerald-400">
            ₹{totalValue.toLocaleString("en-IN", { maximumFractionDigits: 0 })}
          </span>
        </div>
      )}

      {/* Table card */}
      <Card>
        <CardHeader className="pb-0 pt-4 px-4 border-b">
          {/* Tabs + search */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 pb-3">
            <div className="flex gap-1">
              {([
                ["all",      "All",         allOrders.length],
                ["pending",  "Pending",     pendingCount],
                ["executed", "Filled",      executedCount],
                ["failed",   "Failed",      failedCount],
              ] as const).map(([key, label, count]) => (
                <button
                  key={key}
                  onClick={() => setTab(key)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    tab === key
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                  }`}
                >
                  {label}
                  <span className={`ml-1.5 text-[10px] ${tab === key ? "opacity-80" : "opacity-60"}`}>
                    {count}
                  </span>
                </button>
              ))}
            </div>
            <div className="relative sm:ml-auto sm:w-56">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                className="h-8 pl-8 text-xs"
                placeholder="Search symbol or order ID…"
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-4 space-y-2">{[...Array(4)].map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
          ) : !filtered.length ? (
            <div className="flex flex-col items-center gap-3 py-16 text-muted-foreground">
              <BookOpen className="h-10 w-10 opacity-30" />
              <p className="text-sm">
                {allOrders.length === 0 ? "No orders placed today." : "No orders match your filter."}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-6"></TableHead>
                    <TableHead>Time</TableHead>
                    <TableHead>Symbol</TableHead>
                    <TableHead>Side</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Prd</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Price</TableHead>
                    <TableHead className="text-right">Filled</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map(order => {
                    const isBuy     = order.trantype === "B";
                    const sym       = order.tsym.replace(/-EQ$/, "");
                    const canCancel = PENDING_STATUSES.has(order.status) && order.status !== "CANCEL_PENDING";
                    const isOpen    = expandedRow === order.norenordno;
                    const filled    = parseN(order.fillshares) ?? 0;
                    const qty       = parseN(order.qty) ?? 0;

                    return (
                      <React.Fragment key={order.norenordno}>
                        <TableRow
                          className={`hover:bg-muted/20 cursor-pointer border-l-2 ${
                            isBuy ? "border-l-emerald-500/40" : "border-l-rose-500/40"
                          } ${isOpen ? "bg-muted/10" : ""}`}
                          onClick={() => setExpandedRow(isOpen ? null : order.norenordno)}
                        >
                          <TableCell className="pr-0">
                            {isOpen
                              ? <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
                              : <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                            }
                          </TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap">
                            {fmtTime(order.norentm)}
                          </TableCell>
                          <TableCell>
                            <span className="font-medium">{sym}</span>
                            <div className="text-[10px] text-muted-foreground">{order.exch}</div>
                          </TableCell>
                          <TableCell>
                            <span className={`inline-flex items-center gap-1 text-xs font-bold ${isBuy ? "text-emerald-400" : "text-rose-400"}`}>
                              {isBuy ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                              {isBuy ? "BUY" : "SELL"}
                            </span>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-[10px] px-1.5">{priceTypeLabel(order.prctyp)}</Badge>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-[10px] px-1.5">{productLabel(order.prd)}</Badge>
                          </TableCell>
                          <TableCell className="text-right font-mono text-sm">{qty}</TableCell>
                          <TableCell className="text-right font-mono text-sm">
                            {order.prctyp === "MKT" ? <span className="text-muted-foreground text-xs">Market</span> : fmtPrice(parseN(order.prc))}
                          </TableCell>
                          <TableCell className="text-right">
                            <span className="font-mono text-sm">{filled}</span>
                            {qty > 0 && filled > 0 && filled < qty && (
                              <div className="text-[10px] text-amber-400">{Math.round((filled / qty) * 100)}%</div>
                            )}
                          </TableCell>
                          <TableCell>
                            <StatusBadge status={order.status} />
                          </TableCell>
                          <TableCell onClick={e => e.stopPropagation()}>
                            {canCancel && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-xs gap-1 border-rose-500/40 text-rose-400 hover:bg-rose-950/30"
                                onClick={() => setCancelTarget(order)}
                              >
                                <X className="h-3 w-3" />
                                Cancel
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                        {isOpen && <OrderRowDetail order={order} />}
                      </React.Fragment>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Cancel confirmation dialog */}
      {cancelTarget && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <Card className="w-full max-w-sm">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-amber-400" />
                <span className="font-semibold">Cancel Order</span>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="bg-muted/30 rounded-lg p-4 space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Symbol</span>
                  <span className="font-mono font-bold">{cancelTarget.tsym.replace(/-EQ$/, "")}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Side</span>
                  <span className={`font-semibold ${cancelTarget.trantype === "B" ? "text-emerald-400" : "text-rose-400"}`}>
                    {cancelTarget.trantype === "B" ? "BUY" : "SELL"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Qty</span>
                  <span className="font-mono">{cancelTarget.qty}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Price</span>
                  <span className="font-mono">
                    {cancelTarget.prctyp === "MKT" ? "Market" : fmtPrice(parseN(cancelTarget.prc))}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Order ID</span>
                  <span className="font-mono text-xs text-muted-foreground">{cancelTarget.norenordno}</span>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                This will send a cancellation request to the exchange. Partially filled orders may have some shares already executed.
              </p>
              <div className="flex gap-3">
                <Button variant="outline" className="flex-1" onClick={() => setCancelTarget(null)}>
                  Keep Order
                </Button>
                <Button
                  variant="destructive"
                  className="flex-1"
                  onClick={() => cancelMutation.mutate(cancelTarget.norenordno)}
                  disabled={cancelMutation.isPending}
                >
                  {cancelMutation.isPending && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                  Cancel Order
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
