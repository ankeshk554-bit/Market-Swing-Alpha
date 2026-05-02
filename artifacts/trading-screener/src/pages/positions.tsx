import React, { useState, useEffect, useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import {
  RefreshCw, TrendingUp, TrendingDown, Wallet, BarChart3,
  AlertCircle, WifiOff, Loader2, X, Activity, Clock,
} from "lucide-react";
import { Link } from "wouter";
import { OrderDialog } from "@/components/order-dialog";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const REFRESH_INTERVAL_MS = 10_000;

// ─── Shoonya position shape ───────────────────────────────────────────────────

interface RawPosition {
  tsym: string;
  exch: string;
  prd: string;        // C=CNC, M=MIS, H=NRML
  netqty: string;     // net qty (negative = short)
  netavgprc: string;  // average cost price
  lp?: string;        // last price (sometimes returned)
  urmtom?: string;    // unrealised MTM
  rpnl?: string;      // realised P&L
  daybuyqty?: string;
  daysellqty?: string;
  cfbuyqty?: string;
  cfsellqty?: string;
  cfbuyavgprc?: string;
  cfsellavgprc?: string;
  upldprc?: string;
}

interface LiveQuote {
  lp: number; h: number; l: number; o: number; c: number; pc: number;
}

interface Position {
  symbol: string;        // clean NSE symbol (no -EQ)
  exchange: string;
  product: string;
  netQty: number;
  avgPrice: number;
  ltp: number | null;    // from live quote polling
  urmtom: number | null; // from Shoonya (if available)
  rpnl: number | null;
  mtmPnl: number | null; // computed from ltp if available
  dayPnl: number | null;
  investedValue: number;
}

interface FundsData {
  cash?: string; marginavail?: string; marginused?: string; brkcollamt?: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function parseN(s: string | undefined): number | null {
  if (!s) return null;
  const v = parseFloat(s);
  return isNaN(v) ? null : v;
}

function fmtPnl(v: number | null) {
  if (v == null) return "—";
  const sign = v >= 0 ? "+" : "";
  return `${sign}₹${Math.abs(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

function fmtPrice(v: number | null) {
  if (v == null) return "—";
  return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function productLabel(prd: string) {
  return prd === "C" ? "CNC" : prd === "M" ? "MIS" : prd === "H" ? "NRML" : prd;
}

// ─── Countdown ring ───────────────────────────────────────────────────────────

function RefreshCountdown({ nextAt }: { nextAt: number }) {
  const [remaining, setRemaining] = useState(REFRESH_INTERVAL_MS);
  useEffect(() => {
    const tick = setInterval(() => {
      const r = Math.max(0, nextAt - Date.now());
      setRemaining(r);
    }, 100);
    return () => clearInterval(tick);
  }, [nextAt]);

  const pct = 1 - remaining / REFRESH_INTERVAL_MS;
  const r = 8, circ = 2 * Math.PI * r;

  return (
    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <svg width="22" height="22" viewBox="0 0 22 22" className="-rotate-90">
        <circle cx="11" cy="11" r={r} fill="none" stroke="currentColor" strokeWidth="2.5" className="opacity-20" />
        <circle
          cx="11" cy="11" r={r} fill="none"
          stroke="currentColor" strokeWidth="2.5"
          strokeDasharray={circ}
          strokeDashoffset={circ * (1 - pct)}
          strokeLinecap="round"
          className="text-primary transition-all duration-100"
        />
      </svg>
      <span>{(remaining / 1000).toFixed(0)}s</span>
    </div>
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export default function Positions() {
  const qc = useQueryClient();
  const [nextRefreshAt, setNextRefreshAt] = useState(Date.now() + REFRESH_INTERVAL_MS);
  const [squareOffTarget, setSquareOffTarget] = useState<Position | null>(null);

  // Connection status
  const { data: liveStatus } = useQuery<{ connected: boolean; wsReady: boolean; userId: string | null }>({
    queryKey: ["live-status"],
    queryFn: async () => { const r = await fetch(`${BASE}/api/live/status`); return r.json(); },
    refetchInterval: 30_000, staleTime: 10_000,
  });
  const isConnected = !!(liveStatus?.connected);

  // Raw positions from Shoonya
  const { data: rawData, isLoading, dataUpdatedAt, refetch: refetchPositions } = useQuery<{ positions: RawPosition[] }>({
    queryKey: ["live-positions"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/live/positions`);
      if (!r.ok) throw new Error("Failed to fetch positions");
      return r.json();
    },
    enabled: isConnected,
    refetchInterval: REFRESH_INTERVAL_MS,
    staleTime: 8_000,
  });

  // Track next refresh time
  useEffect(() => {
    if (dataUpdatedAt) setNextRefreshAt(dataUpdatedAt + REFRESH_INTERVAL_MS);
  }, [dataUpdatedAt]);

  // Funds
  const { data: funds } = useQuery<FundsData>({
    queryKey: ["live-funds"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/live/funds`);
      if (!r.ok) throw new Error("no funds");
      return r.json();
    },
    enabled: isConnected,
    refetchInterval: REFRESH_INTERVAL_MS,
    staleTime: 8_000,
  });

  // Parse raw positions into typed positions
  const positions: Position[] = (rawData?.positions ?? [])
    .map((p): Position => {
      const sym = p.tsym.replace(/-EQ$/, "");
      const netQty = parseN(p.netqty) ?? 0;
      const avgPrice = parseN(p.netavgprc) ?? 0;
      const urmtom = parseN(p.urmtom);
      const rpnl = parseN(p.rpnl);
      const ltp = parseN(p.lp);
      const mtmPnl = urmtom;
      const dayPnl = urmtom != null && rpnl != null ? urmtom + rpnl : urmtom ?? rpnl;
      return {
        symbol: sym,
        exchange: p.exch ?? "NSE",
        product: p.prd,
        netQty,
        avgPrice,
        ltp,
        urmtom,
        rpnl,
        mtmPnl,
        dayPnl,
        investedValue: Math.abs(netQty) * avgPrice,
      };
    })
    .filter(p => p.netQty !== 0); // hide flat positions

  // Live quote polling for each open position (for real-time LTP)
  const symbols = positions.map(p => p.symbol);

  const liveQuoteQueries = symbols.map(sym => {
    // We'll use a combined fetch approach below
    return sym;
  });

  const { data: liveQuoteMap } = useQuery<Record<string, LiveQuote>>({
    queryKey: ["positions-live-quotes", symbols.join(",")],
    queryFn: async () => {
      if (!symbols.length) return {};
      const results = await Promise.all(
        symbols.map(async sym => {
          try {
            const r = await fetch(`${BASE}/api/live/quote/${sym}`);
            if (!r.ok) return [sym, null] as const;
            const q = await r.json();
            return [sym, q] as const;
          } catch { return [sym, null] as const; }
        })
      );
      return Object.fromEntries(results.filter(([, q]) => q != null)) as Record<string, LiveQuote>;
    },
    enabled: isConnected && symbols.length > 0,
    refetchInterval: 10_000,
    staleTime: 8_000,
  });

  // Merge live quotes into positions
  const enrichedPositions: (Position & { liveLtp: number | null; liveMtmPnl: number | null })[] = positions.map(p => {
    const q = liveQuoteMap?.[p.symbol];
    const liveLtp = q?.lp ?? p.ltp;
    const liveMtmPnl = liveLtp != null
      ? (liveLtp - p.avgPrice) * p.netQty
      : p.mtmPnl;
    return { ...p, liveLtp, liveMtmPnl };
  });

  // Aggregate stats
  const totalMtm = enrichedPositions.reduce((s, p) => s + (p.liveMtmPnl ?? 0), 0);
  const totalRpnl = enrichedPositions.reduce((s, p) => s + (p.rpnl ?? 0), 0);
  const totalInvested = enrichedPositions.reduce((s, p) => s + p.investedValue, 0);
  const availFunds = parseN(funds?.marginavail ?? funds?.cash ?? "") ?? null;

  // Square off (place reverse order at market)
  const squareOffMutation = useMutation({
    mutationFn: async (pos: Position) => {
      const r = await fetch(`${BASE}/api/live/order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: pos.symbol,
          transactionType: pos.netQty > 0 ? "S" : "B",
          quantity: Math.abs(pos.netQty),
          price: 0,
          product: pos.product,
          priceType: "MKT",
          remarks: "SquareOff-IndiaSwingTrader",
        }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error ?? "Square off failed");
      return data;
    },
    onSuccess: (data, pos) => {
      toast.success(`${pos.symbol} square off order placed — ID: ${data.orderId}`);
      setSquareOffTarget(null);
      setTimeout(() => qc.invalidateQueries({ queryKey: ["live-positions"] }), 2000);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const handleManualRefresh = useCallback(() => {
    refetchPositions();
    setNextRefreshAt(Date.now() + REFRESH_INTERVAL_MS);
  }, [refetchPositions]);

  // ── Render ─────────────────────────────────────────────────────────────────

  if (!isConnected) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Live Positions</h1>
          <p className="text-muted-foreground mt-1">Real-time view of your Shoonya portfolio</p>
        </div>
        <Card className="py-16">
          <CardContent className="flex flex-col items-center gap-4 text-center">
            <WifiOff className="h-12 w-12 text-muted-foreground/40" />
            <div>
              <p className="font-semibold text-lg">Shoonya not connected</p>
              <p className="text-sm text-muted-foreground mt-1 max-w-sm">
                Add your Shoonya credentials as environment secrets to enable live positions, order placement, and real-time P&L.
              </p>
            </div>
            <div className="mt-2 bg-muted/30 rounded-lg p-4 text-left text-xs text-muted-foreground space-y-1 max-w-sm">
              <p className="font-semibold text-foreground mb-2">Required secrets:</p>
              {["SHOONYA_USER_ID", "SHOONYA_PASSWORD", "SHOONYA_VENDOR_CODE", "SHOONYA_APP_KEY", "SHOONYA_TOTP_KEY"].map(s => (
                <div key={s} className="font-mono">{s}</div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-20">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Live Positions</h1>
          <div className="flex items-center gap-2 mt-1">
            <p className="text-muted-foreground text-sm">Real-time P&L — {liveStatus?.userId}</p>
            <span className="flex items-center gap-1 text-[10px] font-bold text-emerald-400 bg-emerald-950/50 border border-emerald-500/30 px-1.5 py-0.5 rounded-full">
              <span className="animate-pulse h-1.5 w-1.5 bg-emerald-400 rounded-full inline-block" />
              LIVE
            </span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {dataUpdatedAt > 0 && <RefreshCountdown nextAt={nextRefreshAt} />}
          <Button variant="ghost" size="sm" className="h-8 px-2 gap-1.5" onClick={handleManualRefresh} disabled={isLoading}>
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          {
            label: "Open Positions", value: enrichedPositions.length,
            sub: `across ${[...new Set(enrichedPositions.map(p => p.product))].map(productLabel).join(", ") || "—"}`,
            color: "text-blue-400", icon: BarChart3,
          },
          {
            label: "MTM P&L", value: fmtPnl(totalMtm),
            sub: totalMtm >= 0 ? "unrealised gain" : "unrealised loss",
            color: totalMtm >= 0 ? "text-emerald-400" : "text-rose-400", icon: totalMtm >= 0 ? TrendingUp : TrendingDown,
          },
          {
            label: "Realised P&L", value: fmtPnl(totalRpnl),
            sub: "closed trades today",
            color: totalRpnl >= 0 ? "text-emerald-400" : "text-rose-400", icon: Activity,
          },
          {
            label: "Available Margin", value: availFunds != null ? `₹${availFunds.toLocaleString("en-IN", { maximumFractionDigits: 0 })}` : "—",
            sub: "free for new trades",
            color: "text-purple-400", icon: Wallet,
          },
        ].map(card => (
          <Card key={card.label} className="py-3 px-4">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <card.icon className="h-3 w-3" />
              {card.label}
            </div>
            <div className={`text-xl font-bold font-mono mt-1 ${card.color}`}>{card.value}</div>
            <div className="text-[10px] text-muted-foreground/60 mt-0.5">{card.sub}</div>
          </Card>
        ))}
      </div>

      {/* Positions table */}
      <Card>
        <CardHeader className="pb-3 border-b">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-emerald-400" />
              <span className="font-semibold">Open Positions</span>
              {dataUpdatedAt > 0 && (
                <span className="text-xs text-muted-foreground flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  {new Date(dataUpdatedAt).toLocaleTimeString()}
                </span>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-4 space-y-2">{[...Array(3)].map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
          ) : !enrichedPositions.length ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center text-muted-foreground">
              <BarChart3 className="h-10 w-10 opacity-30" />
              <p className="text-sm">No open positions. Place a trade to get started.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Symbol</TableHead>
                    <TableHead>Product</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Avg Price</TableHead>
                    <TableHead className="text-right">LTP</TableHead>
                    <TableHead className="text-right">Invested</TableHead>
                    <TableHead className="text-right">MTM P&L</TableHead>
                    <TableHead className="text-right">Realised</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {enrichedPositions.map(pos => {
                    const isLong = pos.netQty > 0;
                    const pnlColor = (pos.liveMtmPnl ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400";
                    const rpnlColor = (pos.rpnl ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400";
                    const ltpChg = pos.liveLtp && pos.avgPrice
                      ? ((pos.liveLtp - pos.avgPrice) / pos.avgPrice) * 100 * (isLong ? 1 : -1)
                      : null;

                    return (
                      <TableRow
                        key={`${pos.symbol}-${pos.product}`}
                        className={`hover:bg-muted/20 border-l-2 ${isLong ? "border-l-emerald-500/50" : "border-l-rose-500/50"}`}
                      >
                        <TableCell>
                          <Link href={`/stocks/${pos.symbol}`} className="hover:text-primary">
                            <div className="font-medium">{pos.symbol}</div>
                            <div className="text-[10px] text-muted-foreground">{pos.exchange}</div>
                          </Link>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[10px] px-1.5">
                            {productLabel(pos.product)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <span className={`font-mono font-semibold ${isLong ? "text-emerald-400" : "text-rose-400"}`}>
                            {isLong ? "+" : ""}{pos.netQty}
                          </span>
                          <div className="text-[10px] text-muted-foreground">{isLong ? "LONG" : "SHORT"}</div>
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          {fmtPrice(pos.avgPrice)}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="font-mono text-sm">
                            {pos.liveLtp != null ? fmtPrice(pos.liveLtp) : "—"}
                          </div>
                          {ltpChg != null && (
                            <div className={`text-[10px] font-mono ${ltpChg >= 0 ? "text-emerald-400/70" : "text-rose-400/70"}`}>
                              {ltpChg >= 0 ? "+" : ""}{ltpChg.toFixed(2)}%
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm text-muted-foreground">
                          {fmtPrice(pos.investedValue)}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className={`font-mono font-bold text-sm ${pnlColor}`}>
                            {fmtPnl(pos.liveMtmPnl)}
                          </div>
                          {pos.liveLtp && pos.avgPrice && (
                            <div className={`text-[10px] font-mono ${pnlColor} opacity-70`}>
                              {((pos.liveLtp - pos.avgPrice) / pos.avgPrice * 100).toFixed(2)}%
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className={`font-mono text-sm ${rpnlColor}`}>
                            {fmtPnl(pos.rpnl)}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Button
                            size="sm"
                            variant="outline"
                            className={`h-7 px-2.5 text-xs gap-1 ${isLong
                              ? "border-rose-500/40 text-rose-400 hover:bg-rose-950/30"
                              : "border-emerald-500/40 text-emerald-400 hover:bg-emerald-950/30"
                            }`}
                            onClick={() => setSquareOffTarget(pos)}
                          >
                            <X className="h-3 w-3" />
                            {isLong ? "Sell" : "Buy"} to Close
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* P&L bar when positions exist */}
      {enrichedPositions.length > 0 && (
        <Card className="p-4">
          <div className="flex items-center justify-between mb-3">
            <span className="text-sm font-semibold">Position Breakdown</span>
            <span className={`text-sm font-mono font-bold ${totalMtm >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
              Total MTM: {fmtPnl(totalMtm)}
            </span>
          </div>
          <div className="space-y-2">
            {enrichedPositions.map(pos => {
              const maxAbs = Math.max(...enrichedPositions.map(p => Math.abs(p.liveMtmPnl ?? 0)), 1);
              const pct = Math.abs((pos.liveMtmPnl ?? 0) / maxAbs) * 100;
              const isGain = (pos.liveMtmPnl ?? 0) >= 0;
              return (
                <div key={`bar-${pos.symbol}-${pos.product}`} className="flex items-center gap-3">
                  <span className="font-mono text-xs w-24 shrink-0">{pos.symbol}</span>
                  <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${isGain ? "bg-emerald-500" : "bg-rose-500"}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className={`font-mono text-xs w-28 text-right ${isGain ? "text-emerald-400" : "text-rose-400"}`}>
                    {fmtPnl(pos.liveMtmPnl)}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Square off confirmation dialog */}
      {squareOffTarget && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <Card className="w-full max-w-sm">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-5 w-5 text-amber-400" />
                <span className="font-semibold">Confirm Square Off</span>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="bg-muted/30 rounded-lg p-4 space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Symbol</span>
                  <span className="font-mono font-bold">{squareOffTarget.symbol}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Action</span>
                  <span className={`font-semibold ${squareOffTarget.netQty > 0 ? "text-rose-400" : "text-emerald-400"}`}>
                    {squareOffTarget.netQty > 0 ? "SELL" : "BUY"} {Math.abs(squareOffTarget.netQty)} qty
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Order Type</span>
                  <span>Market (MKT)</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Current MTM</span>
                  <span className={`font-mono ${(squareOffTarget.liveMtmPnl ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                    {fmtPnl(squareOffTarget.liveMtmPnl)}
                  </span>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                This will place a market order to close your entire {squareOffTarget.symbol} position at the best available price.
              </p>
              <div className="flex gap-3">
                <Button variant="outline" className="flex-1" onClick={() => setSquareOffTarget(null)}>
                  Cancel
                </Button>
                <Button
                  className={`flex-1 ${squareOffTarget.netQty > 0 ? "bg-rose-600 hover:bg-rose-700" : "bg-emerald-600 hover:bg-emerald-700"} text-white`}
                  onClick={() => squareOffMutation.mutate(squareOffTarget)}
                  disabled={squareOffMutation.isPending}
                >
                  {squareOffMutation.isPending && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                  Confirm
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
