import React from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Link } from "wouter";
import {
  TrendingUp, TrendingDown, Wallet, Activity, ArrowRight,
  CheckCircle2, XCircle, LayoutDashboard, ClipboardList,
} from "lucide-react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

// ─── Types ────────────────────────────────────────────────────────────────────

interface JournalEntry {
  id: number;
  symbol: string;
  direction: "BUY" | "SELL";
  setup: string;
  entryPrice: number;
  exitPrice: number | null;
  quantity: number;
  pnl: number | null;
  pnlPct: number | null;
  status: "OPEN" | "CLOSED" | "CANCELLED";
  exitedAt: string | null;
  createdAt: string;
}

interface RawPosition {
  tsym: string;
  netqty: string;
  netavgprc: string;
  urmtom?: string;
  lp?: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function isToday(dateStr: string | null) {
  if (!dateStr) return false;
  const d = new Date(dateStr);
  const now = new Date();
  return d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth()
    && d.getDate() === now.getDate();
}

function fmtPnl(v: number, showSign = true) {
  const sign = showSign ? (v >= 0 ? "+" : "") : "";
  return `${sign}₹${Math.abs(v).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

function fmtPct(v: number) {
  const sign = v >= 0 ? "+" : "";
  return `${sign}${v.toFixed(2)}%`;
}

function parseN(s: string | undefined): number | null {
  if (!s) return null;
  const v = parseFloat(s);
  return isNaN(v) ? null : v;
}

// ─── Mini P&L bar ─────────────────────────────────────────────────────────────

function MiniBar({ items }: { items: { symbol: string; pnl: number }[] }) {
  if (!items.length) return null;
  const maxAbs = Math.max(...items.map(i => Math.abs(i.pnl)), 1);
  return (
    <div className="space-y-1.5 mt-3">
      {items.slice(0, 5).map(item => (
        <div key={item.symbol} className="flex items-center gap-2">
          <Link href={`/stocks/${item.symbol}`} className="text-[10px] font-mono w-20 shrink-0 hover:text-primary truncate">
            {item.symbol}
          </Link>
          <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${item.pnl >= 0 ? "bg-emerald-500" : "bg-rose-500"}`}
              style={{ width: `${(Math.abs(item.pnl) / maxAbs) * 100}%` }}
            />
          </div>
          <span className={`text-[10px] font-mono w-20 text-right ${item.pnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
            {fmtPnl(item.pnl)}
          </span>
        </div>
      ))}
    </div>
  );
}

// ─── Main widget ──────────────────────────────────────────────────────────────

export function DailyPnlWidget() {
  const { data: liveStatus } = useQuery<{ connected: boolean }>({
    queryKey: ["live-status"],
    queryFn: async () => { const r = await fetch(`${BASE}/api/live/status`); return r.json(); },
    refetchInterval: 30_000, staleTime: 15_000,
  });
  const isConnected = !!(liveStatus?.connected);

  const { data: journalEntries = [], isLoading: loadingJournal } = useQuery<JournalEntry[]>({
    queryKey: ["journal"],
    queryFn: async () => { const r = await fetch(`${BASE}/api/journal`); return r.json(); },
    refetchInterval: 60_000, staleTime: 30_000,
  });

  const { data: positionsData, isLoading: loadingPositions } = useQuery<{ positions: RawPosition[] }>({
    queryKey: ["live-positions"],
    queryFn: async () => { const r = await fetch(`${BASE}/api/live/positions`); return r.json(); },
    enabled: isConnected,
    refetchInterval: 15_000, staleTime: 12_000,
  });

  const isLoading = loadingJournal || (isConnected && loadingPositions);

  // ── Realised P&L from today's closed journal entries ──────────────────────
  const todayClosed = journalEntries.filter(e => e.status === "CLOSED" && isToday(e.exitedAt));
  const realisedPnl = todayClosed.reduce((s, e) => s + (e.pnl ?? 0), 0);
  const winners = todayClosed.filter(e => (e.pnl ?? 0) > 0).length;
  const losers  = todayClosed.filter(e => (e.pnl ?? 0) <= 0).length;
  const winRate = todayClosed.length > 0 ? Math.round((winners / todayClosed.length) * 100) : null;

  // Today's open journal entries (placed today)
  const todayOpen = journalEntries.filter(e => e.status === "OPEN" && isToday(e.createdAt));

  // Realised P&L per symbol (for bar chart)
  const realisedBySym = todayClosed.map(e => ({ symbol: e.symbol, pnl: e.pnl ?? 0 }))
    .sort((a, b) => Math.abs(b.pnl) - Math.abs(a.pnl));

  // ── Unrealised MTM from live positions ───────────────────────────────────
  const openPositions = (positionsData?.positions ?? []).filter(p => {
    const qty = parseN(p.netqty) ?? 0;
    return qty !== 0;
  });

  const unrealisedMtm = openPositions.reduce((s, p) => {
    const v = parseN(p.urmtom);
    if (v == null) {
      // Fallback: compute from lp
      const ltp = parseN(p.lp);
      const avg = parseN(p.netavgprc) ?? 0;
      const qty = parseN(p.netqty) ?? 0;
      return ltp != null ? s + (ltp - avg) * qty : s;
    }
    return s + v;
  }, 0);

  // ── Combined total ───────────────────────────────────────────────────────
  const totalDayPnl = realisedPnl + (isConnected ? unrealisedMtm : 0);
  const isPositive  = totalDayPnl >= 0;

  if (isLoading) {
    return (
      <Card>
        <CardHeader className="pb-2 pt-4 px-4">
          <Skeleton className="h-4 w-32" />
        </CardHeader>
        <CardContent className="px-4 pb-4 space-y-3">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-3/4" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="flex flex-col">
      {/* Header */}
      <CardHeader className="pb-2 pt-4 px-4 flex-row items-center justify-between space-y-0">
        <div className="flex items-center gap-2">
          {isPositive
            ? <TrendingUp className="h-4 w-4 text-emerald-400" />
            : <TrendingDown className="h-4 w-4 text-rose-400" />
          }
          <span className="text-sm font-semibold">Today's P&L</span>
        </div>
        <span className="text-[10px] text-muted-foreground">
          {new Date().toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}
        </span>
      </CardHeader>

      <CardContent className="px-4 pb-4 space-y-4 flex-1">
        {/* Big total */}
        <div>
          <div className={`text-3xl font-bold font-mono ${isPositive ? "text-emerald-400" : "text-rose-400"}`}>
            {fmtPnl(totalDayPnl)}
          </div>
          {isConnected && (realisedPnl !== 0 || unrealisedMtm !== 0) && (
            <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground">
              <span>Realised <span className={realisedPnl >= 0 ? "text-emerald-400" : "text-rose-400"}>{fmtPnl(realisedPnl)}</span></span>
              <span className="opacity-40">+</span>
              <span>Unrealised <span className={unrealisedMtm >= 0 ? "text-emerald-400" : "text-rose-400"}>{fmtPnl(unrealisedMtm)}</span></span>
            </div>
          )}
        </div>

        {/* Stats row */}
        <div className="grid grid-cols-3 gap-2 py-3 border-y border-border/50">
          <div className="text-center">
            <div className="text-sm font-mono font-bold">{todayClosed.length}</div>
            <div className="text-[10px] text-muted-foreground mt-0.5">Closed</div>
          </div>
          <div className="text-center border-x border-border/50">
            <div className="text-sm font-mono font-bold">{isConnected ? openPositions.length : todayOpen.length}</div>
            <div className="text-[10px] text-muted-foreground mt-0.5">Open</div>
          </div>
          <div className="text-center">
            <div className={`text-sm font-mono font-bold ${winRate != null ? (winRate >= 50 ? "text-emerald-400" : "text-rose-400") : ""}`}>
              {winRate != null ? `${winRate}%` : "—"}
            </div>
            <div className="text-[10px] text-muted-foreground mt-0.5">Win Rate</div>
          </div>
        </div>

        {/* Win / Loss tally */}
        {todayClosed.length > 0 && (
          <div className="flex items-center gap-3 text-xs">
            <div className="flex items-center gap-1 text-emerald-400">
              <CheckCircle2 className="h-3 w-3" />
              <span>{winners} win{winners !== 1 ? "s" : ""}</span>
            </div>
            <div className="flex items-center gap-1 text-rose-400">
              <XCircle className="h-3 w-3" />
              <span>{losers} loss{losers !== 1 ? "es" : ""}</span>
            </div>
            {todayClosed.length > 0 && (
              <div className="ml-auto text-muted-foreground">
                Avg: <span className={realisedPnl >= 0 ? "text-emerald-400" : "text-rose-400"}>
                  {fmtPnl(realisedPnl / todayClosed.length)}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Per-symbol bar chart */}
        {realisedBySym.length > 0 && <MiniBar items={realisedBySym} />}

        {/* Empty state */}
        {todayClosed.length === 0 && openPositions.length === 0 && !isConnected && (
          <div className="text-center py-2">
            <p className="text-xs text-muted-foreground">No trades recorded today.</p>
            <p className="text-[10px] text-muted-foreground/60 mt-0.5">
              Place a trade or log one in the journal.
            </p>
          </div>
        )}

        {/* Footer links */}
        <div className="flex gap-2 pt-1">
          {isConnected && (
            <Link
              href="/positions"
              className="flex-1 flex items-center justify-center gap-1.5 rounded-md border border-border/60 px-2 py-1.5 text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
            >
              <LayoutDashboard className="h-3 w-3" />
              Positions
              <ArrowRight className="h-3 w-3 ml-auto" />
            </Link>
          )}
          <Link
            href="/journal"
            className="flex-1 flex items-center justify-center gap-1.5 rounded-md border border-border/60 px-2 py-1.5 text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
          >
            <Activity className="h-3 w-3" />
            Journal
            <ArrowRight className="h-3 w-3 ml-auto" />
          </Link>
          {isConnected && (
            <Link
              href="/orders"
              className="flex-1 flex items-center justify-center gap-1.5 rounded-md border border-border/60 px-2 py-1.5 text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
            >
              <ClipboardList className="h-3 w-3" />
              Orders
              <ArrowRight className="h-3 w-3 ml-auto" />
            </Link>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
