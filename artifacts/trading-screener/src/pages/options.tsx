import React, { useMemo, useRef, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as RTooltip,
  ResponsiveContainer, ReferenceLine, Cell, Legend,
} from "recharts";
import { RefreshCw, ChevronDown, TrendingUp, TrendingDown, Minus } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

// ─── Types ────────────────────────────────────────────────────────────────────

interface OptionLeg {
  strike: number; lastPrice: number; bid: number; ask: number;
  volume: number; openInterest: number; impliedVolatility: number;
  inTheMoney: boolean; change: number; percentChange: number;
}

interface ChainRow {
  strike: number;
  call: OptionLeg | null;
  put:  OptionLeg | null;
}

interface OptionsData {
  symbol: string;
  spot: number;
  expirationDates: number[];
  chain: ChainRow[];
  totalCallOI: number;
  totalPutOI: number;
  pcr: number;
  maxPain: number;
  cached: boolean;
  noData?: boolean;
}

// ─── Formatting helpers ───────────────────────────────────────────────────────

function fmtOI(v: number): string {
  if (!v) return "—";
  if (v >= 1e7) return `${(v / 1e7).toFixed(1)}Cr`;
  if (v >= 1e5) return `${(v / 1e5).toFixed(1)}L`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return String(v);
}
function fmtVol(v: number): string {
  if (!v) return "—";
  if (v >= 1e5) return `${(v / 1e5).toFixed(1)}L`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return String(v);
}
function fmtIV(v: number): string {
  return v ? `${(v * 100).toFixed(1)}%` : "—";
}
function fmtPct(v: number): string {
  return `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
}
function fmtPrice(v: number): string {
  return v ? `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}` : "—";
}
function tsToDate(ts: number): string {
  return new Date(ts * 1000).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "2-digit" });
}

const SYMBOLS = ["NIFTY", "BANKNIFTY", "FINNIFTY", "RELIANCE", "TCS", "HDFCBANK", "ICICIBANK", "INFY"];

// ─── OI bar cell ──────────────────────────────────────────────────────────────

function OIBar({ oi, max, side }: { oi: number; max: number; side: "call" | "put" }) {
  const pct = max > 0 ? Math.min((oi / max) * 100, 100) : 0;
  const color = side === "call" ? "bg-emerald-500/25" : "bg-rose-500/25";
  return (
    <div className="flex items-center gap-1 w-full">
      {side === "put" && <div className="flex-1 h-1.5 rounded-full overflow-hidden bg-muted">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%`, backgroundColor: side === "put" ? "rgba(244,63,94,0.5)" : undefined }} />
      </div>}
      <span className="font-mono text-[10px] shrink-0">{fmtOI(oi)}</span>
      {side === "call" && <div className="flex-1 h-1.5 rounded-full overflow-hidden bg-muted">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: "rgba(16,185,129,0.5)" }} />
      </div>}
    </div>
  );
}

// ─── Custom OI chart tooltip ──────────────────────────────────────────────────

function OIChartTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const callOI = payload.find((p: any) => p.dataKey === "callOI")?.value ?? 0;
  const putOI  = payload.find((p: any) => p.dataKey === "putOI")?.value ?? 0;
  return (
    <div className="bg-slate-900 border border-white/15 rounded-xl p-3 shadow-xl text-[11px]">
      <p className="font-bold text-white mb-1.5">Strike {label?.toLocaleString("en-IN")}</p>
      <div className="space-y-1">
        <div className="flex justify-between gap-4">
          <span className="text-emerald-400">Call OI</span>
          <span className="font-mono text-white">{fmtOI(callOI)}</span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-rose-400">Put OI</span>
          <span className="font-mono text-white">{fmtOI(putOI)}</span>
        </div>
        <div className="flex justify-between gap-4 pt-1 border-t border-white/10">
          <span className="text-muted-foreground">PCR</span>
          <span className="font-mono text-white">{callOI > 0 ? (putOI / callOI).toFixed(2) : "—"}</span>
        </div>
      </div>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function OptionsChain() {
  const [symbol, setSymbol] = useState("NIFTY");
  const [expiry, setExpiry]  = useState<number | undefined>();
  const [showExpiry, setShowExpiry] = useState(false);
  const atm = useRef<HTMLTableRowElement>(null);

  const { data, isLoading, isFetching, refetch } = useQuery<OptionsData>({
    queryKey: ["options-chain", symbol, expiry],
    queryFn: async () => {
      const params = new URLSearchParams({ symbol });
      if (expiry) params.set("expiry", String(expiry));
      const r = await fetch(`${BASE}/api/options/chain?${params}`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    staleTime: 60_000,
    retry: 1,
    refetchInterval: 30_000,
  });

  // Auto-scroll to ATM row
  useEffect(() => {
    if (data && atm.current) {
      atm.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [data]);

  const spot  = data?.spot ?? 0;
  const chain = data?.chain ?? [];

  // Find ATM strike (closest to spot)
  const atmStrike = useMemo(() => {
    if (!chain.length || !spot) return null;
    return chain.reduce((best, row) =>
      Math.abs(row.strike - spot) < Math.abs(best.strike - spot) ? row : best
    ).strike;
  }, [chain, spot]);

  // OI chart data — filter ±15 strikes from ATM
  const oiChartData = useMemo(() => {
    if (!chain.length || !atmStrike) return [];
    const idx = chain.findIndex(r => r.strike === atmStrike);
    const slice = chain.slice(Math.max(0, idx - 15), idx + 16);
    return slice.map(r => ({
      strike: r.strike,
      callOI: r.call?.openInterest ?? 0,
      putOI:  r.put?.openInterest  ?? 0,
    }));
  }, [chain, atmStrike]);

  // Max OI across all rows (for inline bars)
  const maxOI = useMemo(() => {
    let m = 0;
    for (const row of chain) {
      if ((row.call?.openInterest ?? 0) > m) m = row.call!.openInterest;
      if ((row.put?.openInterest  ?? 0) > m) m = row.put!.openInterest;
    }
    return m;
  }, [chain]);

  // PCR interpretation
  const pcrSentiment = (pcr: number) =>
    pcr >= 1.3 ? { label: "Bullish", icon: TrendingUp, cls: "text-emerald-400" } :
    pcr >= 0.8 ? { label: "Neutral", icon: Minus,     cls: "text-muted-foreground" } :
                 { label: "Bearish", icon: TrendingDown, cls: "text-rose-400" };

  const pcr = data?.pcr ?? 0;
  const sentiment = pcrSentiment(pcr);

  return (
    <div className="flex flex-col h-[calc(100vh-48px)] overflow-hidden">

      {/* ── Header ── */}
      <div className="px-6 pt-4 pb-3 border-b border-border shrink-0 space-y-3">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-xl font-bold flex items-center gap-2">
              <span>📊</span> Options Chain
            </h1>
            <p className="text-xs text-muted-foreground mt-0.5 flex items-center gap-2">
              Live open interest, IV & max pain analysis
              {data && !data.noData && (
                <span>{data.cached ? "· cached" : "· live"}</span>
              )}
              {(data as any)?.demo && (
                <span className="bg-amber-500/20 text-amber-400 border border-amber-500/30 text-[9px] font-bold px-1.5 py-0.5 rounded uppercase tracking-wide">
                  Demo data
                </span>
              )}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Expiry picker */}
            {data && data.expirationDates.length > 0 && (
              <div className="relative">
                <button
                  onClick={() => setShowExpiry(v => !v)}
                  className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md border border-border text-muted-foreground hover:text-foreground transition-colors"
                >
                  {expiry ? tsToDate(expiry) : "Near Expiry"}
                  <ChevronDown className="h-3 w-3" />
                </button>
                {showExpiry && (
                  <div className="absolute top-full right-0 mt-1 z-30 bg-popover border border-border rounded-xl shadow-2xl p-1.5 min-w-[160px]">
                    <button
                      onClick={() => { setExpiry(undefined); setShowExpiry(false); }}
                      className={`w-full text-left text-xs px-3 py-1.5 rounded-md transition-colors ${!expiry ? "bg-primary/20 text-primary" : "hover:bg-muted text-muted-foreground"}`}
                    >
                      Near Expiry
                    </button>
                    {data.expirationDates.map(ts => (
                      <button
                        key={ts}
                        onClick={() => { setExpiry(ts); setShowExpiry(false); }}
                        className={`w-full text-left text-xs px-3 py-1.5 rounded-md transition-colors ${expiry === ts ? "bg-primary/20 text-primary" : "hover:bg-muted text-muted-foreground"}`}
                      >
                        {tsToDate(ts)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <button
              onClick={() => refetch()}
              disabled={isFetching}
              className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md border border-border text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${isFetching ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Symbol pills */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {SYMBOLS.map(s => (
            <button
              key={s}
              onClick={() => { setSymbol(s); setExpiry(undefined); }}
              className={`text-xs px-3 py-1 rounded-full border transition-all font-medium ${
                symbol === s
                  ? "bg-primary text-primary-foreground border-primary shadow-md"
                  : "border-border text-muted-foreground hover:text-foreground hover:border-muted-foreground/50"
              }`}
            >
              {s}
            </button>
          ))}
        </div>

        {/* Stats bar */}
        {data && !data.noData && (
          <div className="flex items-center gap-6 text-xs flex-wrap">
            <div>
              <span className="text-muted-foreground">Spot</span>
              <span className="ml-1.5 font-bold text-white font-mono">
                {spot.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
              </span>
            </div>
            <div>
              <span className="text-muted-foreground">Max Pain</span>
              <span className="ml-1.5 font-bold text-amber-400 font-mono">
                {data.maxPain.toLocaleString("en-IN")}
              </span>
              <span className={`ml-1 text-[10px] font-mono ${data.maxPain > spot ? "text-emerald-400" : "text-rose-400"}`}>
                ({data.maxPain > spot ? "+" : ""}{((data.maxPain - spot) / spot * 100).toFixed(2)}%)
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-muted-foreground">PCR</span>
              <span className={`font-bold font-mono ${sentiment.cls}`}>{pcr.toFixed(3)}</span>
              <span className={`text-[10px] ${sentiment.cls} flex items-center gap-0.5`}>
                <sentiment.icon className="h-2.5 w-2.5" />{sentiment.label}
              </span>
            </div>
            <div>
              <span className="text-muted-foreground">Call OI</span>
              <span className="ml-1.5 font-mono text-emerald-400">{fmtOI(data.totalCallOI)}</span>
            </div>
            <div>
              <span className="text-muted-foreground">Put OI</span>
              <span className="ml-1.5 font-mono text-rose-400">{fmtOI(data.totalPutOI)}</span>
            </div>
          </div>
        )}
      </div>

      {/* ── Body ── */}
      <div className="flex-1 min-h-0 overflow-hidden flex flex-col" onClick={() => setShowExpiry(false)}>
        {isLoading ? (
          <div className="p-6 space-y-4">
            <Skeleton className="h-48 w-full" />
            <Skeleton className="h-96 w-full" />
          </div>
        ) : data?.noData ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center px-8">
            <span className="text-4xl">📭</span>
            <p className="font-semibold text-lg">No options data available</p>
            <p className="text-sm text-muted-foreground max-w-sm">
              Yahoo Finance doesn't have options data for <strong>{symbol}</strong> right now — this is common for Indian index options which aren't always available via this API.
              Try switching to <strong>RELIANCE</strong>, <strong>TCS</strong>, or <strong>HDFCBANK</strong> for individual stock options.
            </p>
            <div className="flex gap-2 mt-2">
              {["RELIANCE", "TCS", "HDFCBANK"].map(s => (
                <button key={s} onClick={() => setSymbol(s)} className="text-sm px-3 py-1.5 rounded-full border border-primary text-primary hover:bg-primary/10 transition-colors">{s}</button>
              ))}
            </div>
          </div>
        ) : !data || chain.length === 0 ? (
          <div className="flex-1 flex items-center justify-center text-muted-foreground">
            No chain data for this expiry.
          </div>
        ) : (
          <>
            {/* ── OI Concentration Chart ── */}
            <div className="px-4 pt-3 shrink-0" style={{ height: 220 }}>
              <p className="text-[10px] text-muted-foreground font-semibold uppercase tracking-widest mb-1 px-2">
                OI Concentration (±15 strikes from ATM) · <span className="text-emerald-400">■ Call OI</span> · <span className="text-rose-400">■ Put OI</span>
              </p>
              <ResponsiveContainer width="100%" height={180}>
                <BarChart data={oiChartData} margin={{ top: 4, right: 8, bottom: 4, left: 0 }} barCategoryGap="15%">
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                  <XAxis
                    dataKey="strike"
                    tick={{ fontSize: 9, fill: "#64748b" }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={v => v.toLocaleString("en-IN")}
                  />
                  <YAxis
                    tick={{ fontSize: 9, fill: "#64748b" }}
                    axisLine={false}
                    tickLine={false}
                    width={36}
                    tickFormatter={v => fmtOI(v)}
                  />
                  <RTooltip content={<OIChartTooltip />} cursor={{ fill: "rgba(255,255,255,0.04)" }} />
                  {atmStrike && (
                    <ReferenceLine x={atmStrike} stroke="#f59e0b" strokeWidth={1.5} strokeDasharray="4 2"
                      label={{ value: "ATM", position: "top", fill: "#f59e0b", fontSize: 9 }}
                    />
                  )}
                  {data.maxPain && data.maxPain !== atmStrike && (
                    <ReferenceLine x={data.maxPain} stroke="#a78bfa" strokeWidth={1} strokeDasharray="3 3"
                      label={{ value: "Max Pain", position: "insideTopRight", fill: "#a78bfa", fontSize: 9 }}
                    />
                  )}
                  <Bar dataKey="callOI" name="Call OI" fill="#10b981" fillOpacity={0.75} radius={[2, 2, 0, 0]} />
                  <Bar dataKey="putOI"  name="Put OI"  fill="#f43f5e" fillOpacity={0.75} radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* ── Options Chain Table ── */}
            <div className="flex-1 min-h-0 overflow-auto px-4 pb-2">
              <table className="w-full text-[10px] border-separate border-spacing-0">
                <thead className="sticky top-0 z-10 bg-background">
                  <tr>
                    {/* CALL headers */}
                    <th colSpan={6} className="text-center py-1.5 text-emerald-400 font-bold tracking-widest uppercase text-[9px] border-b border-emerald-500/20 bg-emerald-950/10">
                      CALLS
                    </th>
                    <th className="text-center py-1.5 px-3 font-bold text-amber-400 tracking-widest uppercase text-[9px] border-b border-amber-500/20 bg-amber-950/10 min-w-[80px]">
                      STRIKE
                    </th>
                    {/* PUT headers */}
                    <th colSpan={6} className="text-center py-1.5 text-rose-400 font-bold tracking-widest uppercase text-[9px] border-b border-rose-500/20 bg-rose-950/10">
                      PUTS
                    </th>
                  </tr>
                  <tr className="text-muted-foreground">
                    <th className="text-right py-1 px-2 font-medium bg-emerald-950/5 border-b border-emerald-500/10">OI</th>
                    <th className="text-right py-1 px-2 font-medium bg-emerald-950/5 border-b border-emerald-500/10 min-w-[60px]">OI Bar</th>
                    <th className="text-right py-1 px-2 font-medium bg-emerald-950/5 border-b border-emerald-500/10">Vol</th>
                    <th className="text-right py-1 px-2 font-medium bg-emerald-950/5 border-b border-emerald-500/10">IV</th>
                    <th className="text-right py-1 px-2 font-medium bg-emerald-950/5 border-b border-emerald-500/10">LTP</th>
                    <th className="text-right py-1 px-2 font-medium bg-emerald-950/5 border-b border-emerald-500/10">Chg%</th>
                    <th className="text-center py-1 px-3 font-bold bg-amber-950/10 border-b border-amber-500/20 text-amber-400/80">↕</th>
                    <th className="text-left  py-1 px-2 font-medium bg-rose-950/5 border-b border-rose-500/10">Chg%</th>
                    <th className="text-left  py-1 px-2 font-medium bg-rose-950/5 border-b border-rose-500/10">LTP</th>
                    <th className="text-left  py-1 px-2 font-medium bg-rose-950/5 border-b border-rose-500/10">IV</th>
                    <th className="text-left  py-1 px-2 font-medium bg-rose-950/5 border-b border-rose-500/10">Vol</th>
                    <th className="text-left  py-1 px-2 font-medium bg-rose-950/5 border-b border-rose-500/10 min-w-[60px]">OI Bar</th>
                    <th className="text-left  py-1 px-2 font-medium bg-rose-950/5 border-b border-rose-500/10">OI</th>
                  </tr>
                </thead>
                <tbody>
                  {chain.map(row => {
                    const isATM = row.strike === atmStrike;
                    const isMaxPain = row.strike === data.maxPain;
                    const callITM = row.call?.inTheMoney;
                    const putITM  = row.put?.inTheMoney;

                    return (
                      <tr
                        key={row.strike}
                        ref={isATM ? atm : undefined}
                        className={`transition-colors ${
                          isATM
                            ? "bg-amber-950/25 border-y border-amber-500/30"
                            : "hover:bg-muted/30"
                        }`}
                      >
                        {/* ── Call side ── */}
                        <td className={`text-right px-2 py-0.5 font-mono ${callITM ? "bg-emerald-950/15" : ""}`}>
                          {fmtOI(row.call?.openInterest ?? 0)}
                        </td>
                        <td className={`px-2 py-0.5 ${callITM ? "bg-emerald-950/15" : ""}`} style={{ minWidth: 70 }}>
                          <OIBar oi={row.call?.openInterest ?? 0} max={maxOI} side="call" />
                        </td>
                        <td className={`text-right px-2 py-0.5 font-mono text-muted-foreground ${callITM ? "bg-emerald-950/15" : ""}`}>
                          {fmtVol(row.call?.volume ?? 0)}
                        </td>
                        <td className={`text-right px-2 py-0.5 font-mono text-sky-400 ${callITM ? "bg-emerald-950/15" : ""}`}>
                          {fmtIV(row.call?.impliedVolatility ?? 0)}
                        </td>
                        <td className={`text-right px-2 py-0.5 font-mono font-bold ${callITM ? "bg-emerald-950/15 text-emerald-300" : "text-foreground"}`}>
                          {row.call?.lastPrice ? `₹${row.call.lastPrice.toFixed(1)}` : "—"}
                        </td>
                        <td className={`text-right px-2 py-0.5 font-mono ${callITM ? "bg-emerald-950/15" : ""} ${(row.call?.percentChange ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                          {row.call ? fmtPct(row.call.percentChange) : "—"}
                        </td>

                        {/* ── Strike ── */}
                        <td className={`text-center px-3 py-0.5 font-bold font-mono select-none ${
                          isATM ? "text-amber-400 text-[11px]" : isMaxPain ? "text-violet-400" : "text-muted-foreground/70"
                        }`}>
                          {row.strike.toLocaleString("en-IN")}
                          {isATM     && <span className="ml-1 text-[8px] font-bold bg-amber-500/20 text-amber-400 rounded px-0.5">ATM</span>}
                          {isMaxPain && !isATM && <span className="ml-1 text-[8px] font-bold bg-violet-500/20 text-violet-400 rounded px-0.5">MP</span>}
                        </td>

                        {/* ── Put side ── */}
                        <td className={`text-left px-2 py-0.5 font-mono ${putITM ? "bg-rose-950/15" : ""} ${(row.put?.percentChange ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                          {row.put ? fmtPct(row.put.percentChange) : "—"}
                        </td>
                        <td className={`text-left px-2 py-0.5 font-mono font-bold ${putITM ? "bg-rose-950/15 text-rose-300" : "text-foreground"}`}>
                          {row.put?.lastPrice ? `₹${row.put.lastPrice.toFixed(1)}` : "—"}
                        </td>
                        <td className={`text-left px-2 py-0.5 font-mono text-sky-400 ${putITM ? "bg-rose-950/15" : ""}`}>
                          {fmtIV(row.put?.impliedVolatility ?? 0)}
                        </td>
                        <td className={`text-left px-2 py-0.5 font-mono text-muted-foreground ${putITM ? "bg-rose-950/15" : ""}`}>
                          {fmtVol(row.put?.volume ?? 0)}
                        </td>
                        <td className={`px-2 py-0.5 ${putITM ? "bg-rose-950/15" : ""}`} style={{ minWidth: 70 }}>
                          <OIBar oi={row.put?.openInterest ?? 0} max={maxOI} side="put" />
                        </td>
                        <td className={`text-left px-2 py-0.5 font-mono ${putITM ? "bg-rose-950/15" : ""}`}>
                          {fmtOI(row.put?.openInterest ?? 0)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* ── Footer legend ── */}
      {data && !data.noData && chain.length > 0 && (
        <div className="shrink-0 border-t border-border px-6 py-1.5 flex items-center gap-6 text-[9px] text-muted-foreground">
          <span><span className="text-amber-400 font-bold">ATM</span> = At The Money</span>
          <span><span className="text-violet-400 font-bold">MP</span> = Max Pain (price where option writers lose least)</span>
          <span><span className="text-emerald-400/60 font-bold">Green tint</span> = ITM calls</span>
          <span><span className="text-rose-400/60 font-bold">Red tint</span> = ITM puts</span>
          <span><span className="text-sky-400">IV</span> = Implied Volatility</span>
          <span className="ml-auto">PCR &gt; 1.3 = Bullish · PCR &lt; 0.8 = Bearish</span>
        </div>
      )}
    </div>
  );
}
