import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ScatterChart, Scatter, XAxis, YAxis, Tooltip,
  ResponsiveContainer, ReferenceLine, ReferenceArea,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { RefreshCw, LayoutGrid, Crosshair } from "lucide-react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

// ─── Types ────────────────────────────────────────────────────────────────────

interface SectorEntry {
  sector: string;
  emoji: string;
  ret1w: number;
  ret1m: number;
  ret3m: number;
  momentum: number;
  phase: "Leading" | "Improving" | "Weakening" | "Lagging";
  stockCount: number;
}

interface RotationData {
  sectors: SectorEntry[];
  cached: boolean;
  asOf: string;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const PHASE_META: Record<string, { label: string; color: string; bg: string; desc: string }> = {
  Leading:   { label: "Leading",   color: "#10b981", bg: "bg-emerald-500/15 border-emerald-500/30 text-emerald-300", desc: "Strong short & medium-term — stay long" },
  Improving: { label: "Improving", color: "#3b82f6", bg: "bg-blue-500/15 border-blue-500/30 text-blue-300",         desc: "Recovering momentum — watch for entry" },
  Weakening: { label: "Weakening", color: "#f59e0b", bg: "bg-amber-500/15 border-amber-500/30 text-amber-300",     desc: "Was strong, losing steam — tighten stops" },
  Lagging:   { label: "Lagging",   color: "#f43f5e", bg: "bg-rose-500/15 border-rose-500/30 text-rose-300",         desc: "Underperforming across timeframes — avoid" },
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmt(v: number, plus = true) {
  const s = v.toFixed(2);
  return plus && v > 0 ? `+${s}%` : `${s}%`;
}

function retColor(v: number) {
  if (v >= 2)   return "text-emerald-400";
  if (v >= 0)   return "text-emerald-300";
  if (v >= -2)  return "text-rose-300";
  return "text-rose-400";
}

function cardBg(momentum: number) {
  if (momentum >= 3)  return "border-emerald-500/40 bg-emerald-950/30";
  if (momentum >= 1)  return "border-emerald-500/20 bg-emerald-950/15";
  if (momentum >= -1) return "border-rose-500/15 bg-rose-950/10";
  if (momentum >= -3) return "border-rose-500/25 bg-rose-950/20";
  return "border-rose-500/40 bg-rose-950/30";
}

// ─── Custom scatter dot (emoji + label) ──────────────────────────────────────

function SectorDot(props: any) {
  const { cx, cy, payload } = props;
  if (cx === undefined || cy === undefined) return null;
  const meta = PHASE_META[payload.phase] ?? PHASE_META.Lagging;
  return (
    <g>
      <circle cx={cx} cy={cy} r={26} fill={meta.color} fillOpacity={0.12} stroke={meta.color} strokeWidth={1.5} />
      <text x={cx} y={cy + 1} textAnchor="middle" dominantBaseline="middle" fontSize={18}>
        {payload.emoji}
      </text>
      <text x={cx} y={cy + 22} textAnchor="middle" fill="#94a3b8" fontSize={8.5} fontWeight="600" letterSpacing="0.03em">
        {payload.sector.toUpperCase()}
      </text>
    </g>
  );
}

// ─── Custom scatter tooltip ───────────────────────────────────────────────────

function ScatterTooltip({ active, payload }: any) {
  if (!active || !payload?.length) return null;
  const d: SectorEntry = payload[0].payload;
  const meta = PHASE_META[d.phase];
  return (
    <div className="bg-slate-900 border border-white/15 rounded-xl p-3.5 shadow-2xl min-w-[180px]">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-lg">{d.emoji}</span>
        <div>
          <p className="font-bold text-sm text-white">{d.sector}</p>
          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${meta.bg}`}>{meta.label}</span>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
        <span className="text-muted-foreground">1 week</span>
        <span className={`font-mono text-right font-bold ${retColor(d.ret1w)}`}>{fmt(d.ret1w)}</span>
        <span className="text-muted-foreground">1 month</span>
        <span className={`font-mono text-right font-bold ${retColor(d.ret1m)}`}>{fmt(d.ret1m)}</span>
        <span className="text-muted-foreground">3 months</span>
        <span className={`font-mono text-right font-bold ${retColor(d.ret3m)}`}>{fmt(d.ret3m)}</span>
        <span className="text-muted-foreground">Momentum</span>
        <span className={`font-mono text-right font-bold ${retColor(d.momentum)}`}>{fmt(d.momentum)}</span>
      </div>
      <p className="mt-2 pt-2 border-t border-white/10 text-[9px] text-muted-foreground leading-tight">{meta.desc}</p>
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export function SectorRotationHeatmap() {
  const [view, setView] = useState<"grid" | "quadrant">("grid");

  const { data, isLoading, isFetching, refetch } = useQuery<RotationData>({
    queryKey: ["sector-rotation"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/market/sector-rotation`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    staleTime: 60_000,
    refetchInterval: 30_000,
  });

  // Axis bounds for scatter chart
  const maxAbs = data
    ? Math.ceil(Math.max(...data.sectors.flatMap(s => [Math.abs(s.ret1w), Math.abs(s.ret1m)]), 3) + 1)
    : 6;

  return (
    <Card>
      <CardHeader className="pb-3 border-b">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <span className="text-lg">🔄</span>
              Sector Rotation
            </CardTitle>
            <CardDescription className="text-xs mt-0.5">
              Which sectors are leading, recovering, weakening, or lagging right now
              {data && <span className="ml-2 text-muted-foreground/60">· {data.cached ? "cached" : "live"} · as of {new Date(data.asOf).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</span>}
            </CardDescription>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* View toggle */}
            <div className="flex items-center rounded-md border border-border overflow-hidden text-[11px]">
              <button
                className={`px-2.5 py-1 flex items-center gap-1 transition-colors ${view === "grid" ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                onClick={() => setView("grid")}
              >
                <LayoutGrid className="h-3 w-3" />Grid
              </button>
              <button
                className={`px-2.5 py-1 flex items-center gap-1 border-l border-border transition-colors ${view === "quadrant" ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                onClick={() => setView("quadrant")}
              >
                <Crosshair className="h-3 w-3" />RRG Chart
              </button>
            </div>
            <button
              onClick={() => { sectorRotCache_bust(); refetch(); }}
              disabled={isFetching}
              className="flex items-center gap-1 text-xs px-2.5 py-1 rounded-md border border-border text-muted-foreground hover:text-foreground transition-colors h-7 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${isFetching ? "animate-spin" : ""}`} />Refresh
            </button>
          </div>
        </div>

        {/* Phase legend */}
        <div className="flex flex-wrap gap-x-6 gap-y-1.5 mt-3 text-[10px] text-muted-foreground">
          {Object.entries(PHASE_META).map(([key, m]) => (
            <div key={key} className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: m.color }} />
              <span className="font-semibold text-white/60">{m.label}</span>
              <span>— {m.desc.split("—")[1]?.trim() ?? m.desc}</span>
            </div>
          ))}
        </div>
      </CardHeader>

      <CardContent className="pt-4">
        {isLoading ? (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            {Array.from({ length: 10 }).map((_, i) => <Skeleton key={i} className="h-28" />)}
          </div>
        ) : !data || data.sectors.length === 0 ? (
          <div className="h-48 flex items-center justify-center text-muted-foreground text-sm">
            Failed to load sector data.
          </div>
        ) : view === "grid" ? (

          /* ── Heatmap Grid ── */
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
            {data.sectors.map((s) => {
              const meta = PHASE_META[s.phase];
              return (
                <div
                  key={s.sector}
                  className={`rounded-xl border p-3 transition-all hover:scale-[1.02] cursor-default ${cardBg(s.momentum)}`}
                >
                  {/* Header */}
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xl">{s.emoji}</span>
                    <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${meta.bg}`}>
                      {meta.label}
                    </span>
                  </div>

                  {/* Sector name */}
                  <p className="text-sm font-semibold text-foreground leading-tight mb-2">{s.sector}</p>

                  {/* Returns */}
                  <div className="space-y-0.5">
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-muted-foreground">1W</span>
                      <span className={`font-mono font-bold ${retColor(s.ret1w)}`}>{fmt(s.ret1w)}</span>
                    </div>
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-muted-foreground">1M</span>
                      <span className={`font-mono font-bold ${retColor(s.ret1m)}`}>{fmt(s.ret1m)}</span>
                    </div>
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-muted-foreground">3M</span>
                      <span className={`font-mono font-bold ${retColor(s.ret3m)}`}>{fmt(s.ret3m)}</span>
                    </div>
                  </div>

                  {/* Momentum bar */}
                  <div className="mt-2 pt-2 border-t border-white/8">
                    <div className="flex items-center gap-1">
                      <span className="text-[9px] text-muted-foreground">Momentum</span>
                      <div className="flex-1 h-1 bg-muted rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${s.momentum >= 0 ? "bg-emerald-400" : "bg-rose-400"}`}
                          style={{ width: `${Math.min(Math.abs(s.momentum) / 8 * 100, 100)}%` }}
                        />
                      </div>
                      <span className={`text-[9px] font-mono font-bold ${retColor(s.momentum)}`}>{fmt(s.momentum)}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

        ) : (

          /* ── RRG Quadrant Chart ── */
          <div className="space-y-3">
            <div className="relative" style={{ height: 440 }}>
              {/* Quadrant labels */}
              <div className="absolute top-2 left-[52%] text-[9px] font-bold uppercase tracking-widest text-emerald-400/50 pointer-events-none">Leading ▶</div>
              <div className="absolute top-2 left-[2%]  text-[9px] font-bold uppercase tracking-widest text-blue-400/50  pointer-events-none">◀ Improving</div>
              <div className="absolute bottom-12 left-[52%] text-[9px] font-bold uppercase tracking-widest text-amber-400/50 pointer-events-none">Weakening ▶</div>
              <div className="absolute bottom-12 left-[2%]  text-[9px] font-bold uppercase tracking-widest text-rose-400/50  pointer-events-none">◀ Lagging</div>

              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={{ top: 28, right: 40, bottom: 36, left: 0 }}>
                  {/* Quadrant backgrounds */}
                  <ReferenceArea x1={0} x2={maxAbs}  y1={0} y2={maxAbs}  fill="#10b981" fillOpacity={0.04} />
                  <ReferenceArea x1={-maxAbs} x2={0} y1={0} y2={maxAbs}  fill="#3b82f6" fillOpacity={0.04} />
                  <ReferenceArea x1={0} x2={maxAbs}  y1={-maxAbs} y2={0} fill="#f59e0b" fillOpacity={0.04} />
                  <ReferenceArea x1={-maxAbs} x2={0} y1={-maxAbs} y2={0} fill="#f43f5e" fillOpacity={0.04} />

                  <XAxis
                    type="number"
                    dataKey="ret1m"
                    domain={[-maxAbs, maxAbs]}
                    tick={{ fontSize: 10, fill: "#64748b" }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={v => `${v}%`}
                    label={{ value: "1-Month Return →", position: "insideBottom", offset: -18, style: { fontSize: 10, fill: "#64748b" } }}
                  />
                  <YAxis
                    type="number"
                    dataKey="ret1w"
                    domain={[-maxAbs, maxAbs]}
                    tick={{ fontSize: 10, fill: "#64748b" }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={v => `${v}%`}
                    width={38}
                    label={{ value: "1-Week Return →", angle: -90, position: "insideLeft", offset: 14, style: { fontSize: 10, fill: "#64748b" } }}
                  />

                  {/* Zero axes */}
                  <ReferenceLine x={0} stroke="rgba(255,255,255,0.12)" strokeWidth={1} />
                  <ReferenceLine y={0} stroke="rgba(255,255,255,0.12)" strokeWidth={1} />

                  <Tooltip content={<ScatterTooltip />} cursor={false} />
                  <Scatter data={data.sectors} shape={<SectorDot />} isAnimationActive={false} />
                </ScatterChart>
              </ResponsiveContainer>
            </div>

            {/* Mini table below chart */}
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[10px] text-muted-foreground uppercase tracking-wide border-b border-border">
                    <th className="text-left pb-1.5 pl-2 font-medium">Sector</th>
                    <th className="text-right pb-1.5 font-medium">Phase</th>
                    <th className="text-right pb-1.5 font-medium">1W</th>
                    <th className="text-right pb-1.5 font-medium">1M</th>
                    <th className="text-right pb-1.5 pr-2 font-medium">3M</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/40">
                  {[...data.sectors].sort((a, b) => b.momentum - a.momentum).map(s => (
                    <tr key={s.sector} className="hover:bg-muted/30 transition-colors">
                      <td className="py-1.5 pl-2">
                        <span className="mr-1.5">{s.emoji}</span>
                        <span className="font-medium">{s.sector}</span>
                      </td>
                      <td className="py-1.5 text-right">
                        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${PHASE_META[s.phase].bg}`}>
                          {s.phase}
                        </span>
                      </td>
                      <td className={`py-1.5 text-right font-mono ${retColor(s.ret1w)}`}>{fmt(s.ret1w)}</td>
                      <td className={`py-1.5 text-right font-mono ${retColor(s.ret1m)}`}>{fmt(s.ret1m)}</td>
                      <td className={`py-1.5 pr-2 text-right font-mono ${retColor(s.ret3m)}`}>{fmt(s.ret3m)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// Helper to bust cache on manual refresh (endpoint handles its own cache)
function sectorRotCache_bust() { /* no-op — server handles cache, refresh forces refetch */ }
