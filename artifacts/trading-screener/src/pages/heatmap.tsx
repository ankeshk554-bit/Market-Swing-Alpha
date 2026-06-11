import React, { useMemo, useState, useCallback, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Treemap, ResponsiveContainer } from "recharts";
import { useLocation } from "wouter";
import { RefreshCw, ChevronDown } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

// ─── Types ────────────────────────────────────────────────────────────────────

interface StockHeat {
  symbol: string;
  name: string;
  sector: string;
  price: number | null;
  change: number;
  changePct: number;
  marketCap: number;
}

interface HeatmapData {
  stocks: StockHeat[];
  asOf: string;
}

interface Tooltip {
  stock: StockHeat;
  x: number;
  y: number;
}

// ─── Color scale ──────────────────────────────────────────────────────────────

function pctToColor(pct: number): string {
  if (pct >= 4)    return "#14532d";
  if (pct >= 2.5)  return "#15803d";
  if (pct >= 1.5)  return "#16a34a";
  if (pct >= 0.75) return "#22c55e";
  if (pct >= 0.1)  return "#1a3d2a";
  if (pct >= -0.1) return "#1e293b";
  if (pct >= -0.75)return "#3d1a1a";
  if (pct >= -1.5) return "#991b1b";
  if (pct >= -2.5) return "#b91c1c";
  if (pct >= -4)   return "#dc2626";
  return "#7f1d1d";
}

function pctTextColor(pct: number): string {
  if (Math.abs(pct) < 0.1) return "rgba(255,255,255,0.45)";
  return "rgba(255,255,255,0.92)";
}

function fmt(pct: number) {
  return `${pct > 0 ? "+" : ""}${pct.toFixed(2)}%`;
}

const ALL_SECTORS = "All Sectors";

const SECTOR_EMOJI: Record<string, string> = {
  Banking: "🏦", IT: "💻", Energy: "⚡", Auto: "🚗", Pharma: "💊",
  FMCG: "🛒", Metals: "🔩", NBFC: "💳", Telecom: "📡", Infra: "🏗️",
  Healthcare: "🏥", Cement: "🏗", Defence: "🛡️", Fintech: "📱",
  "Real Estate": "🏢", Chemical: "🧪", Consumer: "🛍️",
};

// ─── Custom treemap cell ──────────────────────────────────────────────────────

function makeContent(
  groupBySector: boolean,
  navigate: (path: string) => void,
  setTooltip: (t: Tooltip | null) => void,
) {
  return function Cell(props: any) {
    const { x, y, width, height, name, depth, ...rest } = props;
    if (!width || !height || width < 3 || height < 3) return null;

    // Sector group rectangle (only in grouped mode, depth=1)
    if (groupBySector && depth === 1) {
      return (
        <g>
          <rect
            x={x + 2} y={y + 2} width={width - 4} height={height - 4}
            fill="rgba(255,255,255,0.02)"
            stroke="rgba(255,255,255,0.10)"
            strokeWidth={1}
            rx={4}
          />
          {width > 70 && height > 22 && (
            <text
              x={x + 8} y={y + 16}
              fill="rgba(255,255,255,0.38)"
              fontSize={Math.min(width / 10, 10)}
              fontWeight="700"
              letterSpacing="0.08em"
            >
              {name.toUpperCase()}
            </text>
          )}
        </g>
      );
    }

    // Stock cell (depth=1 flat, depth=2 grouped)
    const isStockDepth = (!groupBySector && depth === 1) || (groupBySector && depth === 2);
    if (!isStockDepth) return null;

    const sym: string = rest.symbol ?? name;
    const pct: number = rest.changePct ?? 0;
    const bg = pctToColor(pct);
    const textCol = pctTextColor(pct);
    const showSym = width > 28 && height > 18;
    const showPct = height > 36 && width > 34;
    const showName = height > 56 && width > 60;
    const fontSize = Math.min(Math.max(width / 5.5, 7), 13);

    return (
      <g
        style={{ cursor: "pointer" }}
        onClick={() => navigate(`/stocks/${sym}`)}
        onMouseEnter={(e) => {
          const stock: StockHeat = {
            symbol: sym, name: rest.name ?? sym,
            sector: rest.sector ?? "", price: rest.price ?? null,
            change: rest.change ?? 0, changePct: pct,
            marketCap: rest.marketCap ?? 0,
          };
          setTooltip({ stock, x: e.clientX, y: e.clientY });
        }}
        onMouseMove={(e) => {
          setTooltip(prev => prev ? { ...prev, x: e.clientX, y: e.clientY } : null);
        }}
        onMouseLeave={() => setTooltip(null)}
      >
        <rect
          x={x + 1} y={y + 1} width={width - 2} height={height - 2}
          fill={bg} rx={3}
        />
        {showSym && (
          <text
            x={x + width / 2}
            y={x + width / 2 > 0 ? (showPct ? y + height / 2 - 9 : y + height / 2) : y + height / 2}
            textAnchor="middle" dominantBaseline="middle"
            fill="white" fontSize={fontSize} fontWeight="700"
          >
            {sym}
          </text>
        )}
        {showPct && (
          <text
            x={x + width / 2} y={y + height / 2 + 8}
            textAnchor="middle" dominantBaseline="middle"
            fill={textCol} fontSize={Math.min(fontSize - 1.5, 10)}
          >
            {fmt(pct)}
          </text>
        )}
        {showName && (
          <text
            x={x + width / 2} y={y + height / 2 + 22}
            textAnchor="middle" dominantBaseline="middle"
            fill="rgba(255,255,255,0.35)" fontSize={8}
          >
            {(rest.name ?? "").slice(0, Math.floor(width / 7))}
          </text>
        )}
      </g>
    );
  };
}

// ─── Tooltip ─────────────────────────────────────────────────────────────────

function HoverTooltip({ tooltip }: { tooltip: Tooltip }) {
  const { stock, x, y } = tooltip;
  const left = x + 16;
  const top  = y - 20;
  return (
    <div
      className="fixed z-50 pointer-events-none"
      style={{ left, top }}
    >
      <div className="bg-slate-900/95 border border-white/15 rounded-xl p-3.5 shadow-2xl min-w-[200px] backdrop-blur-sm">
        <div className="flex items-start justify-between gap-3 mb-2">
          <div>
            <p className="font-bold text-sm text-white leading-tight">{stock.symbol}</p>
            <p className="text-[10px] text-muted-foreground leading-tight mt-0.5">{stock.name}</p>
          </div>
          <span className={`text-sm font-bold font-mono mt-0.5 ${stock.changePct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
            {fmt(stock.changePct)}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[10px]">
          <span className="text-muted-foreground">Price</span>
          <span className="text-right font-mono text-white">₹{stock.price?.toLocaleString("en-IN") ?? "—"}</span>
          <span className="text-muted-foreground">Change</span>
          <span className={`text-right font-mono ${stock.change >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
            {stock.change >= 0 ? "+" : ""}₹{stock.change.toFixed(2)}
          </span>
          <span className="text-muted-foreground">Sector</span>
          <span className="text-right text-white/70">{SECTOR_EMOJI[stock.sector] ?? ""} {stock.sector}</span>
          <span className="text-muted-foreground">Mkt Cap</span>
          <span className="text-right text-white/70">
            {stock.marketCap >= 100000 ? `₹${(stock.marketCap / 100000).toFixed(1)}L Cr` : `₹${(stock.marketCap / 1000).toFixed(0)}K Cr`}
          </span>
        </div>
        <p className="mt-2 pt-2 border-t border-white/10 text-[9px] text-muted-foreground">Click to view stock details</p>
      </div>
    </div>
  );
}

// ─── Color legend ─────────────────────────────────────────────────────────────

const LEGEND_STEPS = [
  { label: "≥+4%",  color: "#14532d" },
  { label: "+2.5%", color: "#15803d" },
  { label: "+1.5%", color: "#16a34a" },
  { label: "+0.75%",color: "#22c55e" },
  { label: "≈0",    color: "#1e293b" },
  { label: "-0.75%",color: "#3d1a1a" },
  { label: "-1.5%", color: "#991b1b" },
  { label: "-2.5%", color: "#b91c1c" },
  { label: "≤-4%",  color: "#7f1d1d" },
];

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function HeatMap() {
  const [, navigate] = useLocation();
  const [sector, setSector]       = useState(ALL_SECTORS);
  const [groupBy, setGroupBy]     = useState<"sector" | "flat">("sector");
  const [sizeBy, setSizeBy]       = useState<"mcap" | "equal">("mcap");
  const [tooltip, setTooltip]     = useState<Tooltip | null>(null);
  const [showSectorPicker, setShowSectorPicker] = useState(false);

  const { data, isLoading, refetch, isFetching } = useQuery<HeatmapData>({
    queryKey: ["market-heatmap"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/market/heatmap`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    staleTime: 5 * 60 * 1000,
    refetchInterval: 30_000,
  });

  const allSectors = useMemo(() => {
    if (!data) return [];
    return Array.from(new Set(data.stocks.map(s => s.sector))).sort();
  }, [data]);

  const filtered = useMemo(() => {
    if (!data) return [];
    let stocks = data.stocks;
    if (sector !== ALL_SECTORS) stocks = stocks.filter(s => s.sector === sector);
    return stocks;
  }, [data, sector]);

  const treeData = useMemo(() => {
    const size = (s: StockHeat) => sizeBy === "mcap" ? s.marketCap : 1;

    if (groupBy === "sector") {
      const map = new Map<string, StockHeat[]>();
      filtered.forEach(s => {
        const arr = map.get(s.sector) ?? [];
        arr.push(s);
        map.set(s.sector, arr);
      });
      return Array.from(map.entries())
        .sort((a, b) =>
          b[1].reduce((sum, s) => sum + size(s), 0) -
          a[1].reduce((sum, s) => sum + size(s), 0)
        )
        .map(([sec, stocks]) => ({
          name: sec,
          children: stocks
            .sort((a, b) => size(b) - size(a))
            .map(s => ({ name: s.symbol, size: size(s), ...s })),
        }));
    }

    return filtered
      .sort((a, b) => size(b) - size(a))
      .map(s => ({ name: s.symbol, size: size(s), ...s }));
  }, [filtered, groupBy, sizeBy]);

  const cellContent = useMemo(
    () => makeContent(groupBy === "sector", navigate, setTooltip),
    [groupBy, navigate],
  );

  // Summary stats
  const stats = useMemo(() => {
    if (!filtered.length) return null;
    const adv = filtered.filter(s => s.changePct > 0).length;
    const dec = filtered.filter(s => s.changePct < 0).length;
    const unch = filtered.length - adv - dec;
    const avgPct = filtered.reduce((a, s) => a + s.changePct, 0) / filtered.length;
    const top3 = [...filtered].sort((a, b) => b.changePct - a.changePct).slice(0, 3);
    const bot3 = [...filtered].sort((a, b) => a.changePct - b.changePct).slice(0, 3);
    return { adv, dec, unch, avgPct, top3, bot3 };
  }, [filtered]);

  return (
    <div className="flex flex-col h-[calc(100vh-48px)] overflow-hidden">

      {/* ── Header ── */}
      <div className="px-6 pt-4 pb-3 border-b border-border shrink-0">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold flex items-center gap-2">
              <span>🗺️</span> Stock Heat Map
            </h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              {filtered.length} stocks · sized by {sizeBy === "mcap" ? "market cap" : "equal weight"} · colored by % change
              {data && <span className="ml-2">· as of {new Date(data.asOf).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</span>}
            </p>
          </div>

          {/* Controls */}
          <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">

            {/* Sector picker */}
            <div className="relative">
              <button
                onClick={() => setShowSectorPicker(v => !v)}
                className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md border border-border text-muted-foreground hover:text-foreground transition-colors"
              >
                {sector === ALL_SECTORS ? "All Sectors" : `${SECTOR_EMOJI[sector] ?? ""} ${sector}`}
                <ChevronDown className="h-3 w-3" />
              </button>
              {showSectorPicker && (
                <div className="absolute top-full right-0 mt-1 z-30 bg-popover border border-border rounded-xl shadow-2xl p-1.5 min-w-[160px]">
                  {[ALL_SECTORS, ...allSectors].map(s => (
                    <button
                      key={s}
                      onClick={() => { setSector(s); setShowSectorPicker(false); }}
                      className={`w-full text-left text-xs px-3 py-1.5 rounded-md transition-colors ${sector === s ? "bg-primary/20 text-primary" : "hover:bg-muted text-muted-foreground hover:text-foreground"}`}
                    >
                      {s === ALL_SECTORS ? "🌐 All Sectors" : `${SECTOR_EMOJI[s] ?? "●"} ${s}`}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Group by toggle */}
            <div className="flex items-center rounded-md border border-border overflow-hidden text-[11px]">
              <button
                onClick={() => setGroupBy("sector")}
                className={`px-2.5 py-1.5 transition-colors ${groupBy === "sector" ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}
              >
                By Sector
              </button>
              <button
                onClick={() => setGroupBy("flat")}
                className={`px-2.5 py-1.5 border-l border-border transition-colors ${groupBy === "flat" ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}
              >
                Flat
              </button>
            </div>

            {/* Size by toggle */}
            <div className="flex items-center rounded-md border border-border overflow-hidden text-[11px]">
              <button
                onClick={() => setSizeBy("mcap")}
                className={`px-2.5 py-1.5 transition-colors ${sizeBy === "mcap" ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}
              >
                Mkt Cap
              </button>
              <button
                onClick={() => setSizeBy("equal")}
                className={`px-2.5 py-1.5 border-l border-border transition-colors ${sizeBy === "equal" ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}
              >
                Equal
              </button>
            </div>

            <button
              onClick={() => refetch()}
              disabled={isFetching}
              className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md border border-border text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${isFetching ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {/* Stats bar + Color legend */}
        <div className="flex items-center justify-between mt-2 gap-4">
          {stats && (
            <div className="flex items-center gap-5 text-[11px]">
              <span className="text-emerald-400 font-semibold">▲ {stats.adv} advancing</span>
              <span className="text-muted-foreground">{stats.unch} unchanged</span>
              <span className="text-rose-400 font-semibold">▼ {stats.dec} declining</span>
              <span className={`font-mono font-semibold ${stats.avgPct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                Avg {fmt(stats.avgPct)}
              </span>
            </div>
          )}
          {/* Color legend */}
          <div className="flex items-center gap-1 shrink-0">
            {LEGEND_STEPS.map((step) => (
              <div key={step.label} className="flex flex-col items-center gap-0.5">
                <div className="h-3 w-7 rounded-sm" style={{ backgroundColor: step.color }} />
                <span className="text-[8px] text-muted-foreground">{step.label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── Treemap ── */}
      <div
        className="flex-1 min-h-0 w-full px-2 pt-2 pb-1"
        onClick={() => setShowSectorPicker(false)}
      >
        {isLoading ? (
          <div className="h-full grid grid-cols-6 gap-1">
            {Array.from({ length: 30 }).map((_, i) => (
              <Skeleton key={i} className="rounded" style={{ height: `${Math.random() * 60 + 60}px` }} />
            ))}
          </div>
        ) : !data || treeData.length === 0 ? (
          <div className="h-full flex items-center justify-center text-muted-foreground">
            No stock data available. The database may not be populated yet.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <Treemap
              data={treeData}
              dataKey="size"
              aspectRatio={4 / 3}
              content={cellContent}
              isAnimationActive={false}
            />
          </ResponsiveContainer>
        )}
      </div>

      {/* ── Top/Bottom bar ── */}
      {stats && (
        <div className="shrink-0 border-t border-border px-6 py-2 flex items-center gap-8 text-[10px]">
          <div className="flex items-center gap-3">
            <span className="text-muted-foreground font-semibold uppercase tracking-wide">Top Gainers</span>
            {stats.top3.map(s => (
              <button
                key={s.symbol}
                onClick={() => navigate(`/stocks/${s.symbol}`)}
                className="flex items-center gap-1 hover:underline"
              >
                <span className="font-bold text-white">{s.symbol}</span>
                <span className="text-emerald-400 font-mono">{fmt(s.changePct)}</span>
              </button>
            ))}
          </div>
          <div className="h-3 w-px bg-border" />
          <div className="flex items-center gap-3">
            <span className="text-muted-foreground font-semibold uppercase tracking-wide">Top Losers</span>
            {stats.bot3.map(s => (
              <button
                key={s.symbol}
                onClick={() => navigate(`/stocks/${s.symbol}`)}
                className="flex items-center gap-1 hover:underline"
              >
                <span className="font-bold text-white">{s.symbol}</span>
                <span className="text-rose-400 font-mono">{fmt(s.changePct)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Hover tooltip ── */}
      {tooltip && <HoverTooltip tooltip={tooltip} />}
    </div>
  );
}
