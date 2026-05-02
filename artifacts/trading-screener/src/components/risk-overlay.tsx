import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ShieldAlert, ShieldCheck, Wallet, Calculator, TrendingDown } from "lucide-react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

interface Props {
  symbol: string;
  currentPrice: number;
  stopLoss?: number;
}

interface FundsData {
  cash?: string; marginavail?: string; marginused?: string;
}
interface RawPosition {
  tsym: string; netqty: string; netavgprc: string; urmtom?: string;
}

function parseN(s: string | undefined): number | null {
  if (!s) return null;
  const v = parseFloat(s);
  return isNaN(v) ? null : v;
}

function fmtINR(v: number) {
  return `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

export function RiskOverlay({ symbol, currentPrice, stopLoss }: Props) {
  const [riskPct, setRiskPct] = useState("1");
  const [customStop, setCustomStop] = useState(stopLoss ? stopLoss.toFixed(2) : "");

  const { data: liveStatus } = useQuery<{ connected: boolean }>({
    queryKey: ["live-status"],
    queryFn: async () => { const r = await fetch(`${BASE}/api/live/status`); return r.json(); },
    staleTime: 15_000,
  });
  const isConnected = !!(liveStatus?.connected);

  const { data: funds } = useQuery<FundsData>({
    queryKey: ["live-funds"],
    queryFn: async () => { const r = await fetch(`${BASE}/api/live/funds`); return r.json(); },
    enabled: isConnected, staleTime: 30_000,
  });

  const { data: posData } = useQuery<{ positions: RawPosition[] }>({
    queryKey: ["live-positions"],
    queryFn: async () => { const r = await fetch(`${BASE}/api/live/positions`); return r.json(); },
    enabled: isConnected, staleTime: 15_000,
    refetchInterval: 15_000,
  });

  const availCapital = parseN(funds?.marginavail ?? funds?.cash ?? "");
  const riskFraction = Math.max(0.1, Math.min(10, parseFloat(riskPct) || 1)) / 100;
  const riskBudget = availCapital != null ? availCapital * riskFraction : null;

  const stopPrice = parseFloat(customStop) || stopLoss;
  const riskPerShare = stopPrice ? Math.abs(currentPrice - stopPrice) : null;
  const suggestedQty = riskBudget && riskPerShare && riskPerShare > 0
    ? Math.floor(riskBudget / riskPerShare)
    : null;
  const suggestedValue = suggestedQty != null ? suggestedQty * currentPrice : null;

  // Existing position in this stock
  const existingPos = (posData?.positions ?? []).find(p =>
    p.tsym.replace(/-EQ$/, "").toUpperCase() === symbol.toUpperCase() && parseN(p.netqty) !== 0
  );
  const existingQty = existingPos ? parseN(existingPos.netqty) : null;
  const existingAvg = existingPos ? parseN(existingPos.netavgprc) : null;
  const existingValue = existingQty != null && existingAvg != null
    ? Math.abs(existingQty) * existingAvg : null;
  const existingExposurePct = existingValue != null && availCapital != null && availCapital > 0
    ? (existingValue / availCapital) * 100 : null;

  // Risk breach check
  const orderRisk = suggestedQty && riskPerShare ? suggestedQty * riskPerShare : null;
  const isOverRisk = orderRisk != null && riskBudget != null && orderRisk > riskBudget * 1.1;

  return (
    <Card>
      <CardHeader className="pb-2 pt-4 px-4 flex-row items-center gap-2 space-y-0">
        <ShieldCheck className="h-4 w-4 text-blue-400" />
        <span className="font-semibold text-sm">Risk Calculator</span>
      </CardHeader>
      <CardContent className="px-4 pb-4 space-y-4">

        {/* Existing position in this stock */}
        {existingPos && existingQty != null && (
          <div className={`rounded-lg border px-3 py-2.5 text-xs space-y-1 ${
            existingQty > 0 ? "border-emerald-500/30 bg-emerald-950/20" : "border-rose-500/30 bg-rose-950/20"
          }`}>
            <div className="flex items-center justify-between font-semibold">
              <span className={existingQty > 0 ? "text-emerald-400" : "text-rose-400"}>
                {existingQty > 0 ? "▲ LONG" : "▼ SHORT"} {Math.abs(existingQty)} shares
              </span>
              <span className="font-mono">{fmtINR(existingAvg ?? 0)}</span>
            </div>
            {existingExposurePct != null && (
              <div className="text-muted-foreground">
                Exposure: <span className="font-mono text-foreground">{existingExposurePct.toFixed(1)}%</span> of capital
                {existingExposurePct > 20 && (
                  <span className="ml-1 text-amber-400">(concentrated)</span>
                )}
              </div>
            )}
          </div>
        )}

        {/* Capital */}
        {isConnected && availCapital != null && (
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1 text-muted-foreground">
              <Wallet className="h-3 w-3" /> Available Capital
            </span>
            <span className="font-mono font-semibold">{fmtINR(availCapital)}</span>
          </div>
        )}

        {!isConnected && (
          <p className="text-xs text-muted-foreground text-center py-2">
            Connect Shoonya to enable live capital &amp; position data.
          </p>
        )}

        {/* Risk % input */}
        <div className="space-y-1.5">
          <Label className="text-xs flex items-center gap-1">
            <ShieldAlert className="h-3 w-3 text-amber-400" />
            Risk per trade (% of capital)
          </Label>
          <div className="flex gap-1">
            {["0.5", "1", "1.5", "2"].map(p => (
              <button
                key={p}
                onClick={() => setRiskPct(p)}
                className={`flex-1 rounded text-[10px] py-1 border transition-colors ${
                  riskPct === p
                    ? "bg-blue-500/20 text-blue-400 border-blue-500/40"
                    : "text-muted-foreground border-border hover:border-muted-foreground"
                }`}
              >
                {p}%
              </button>
            ))}
            <input
              className="flex-1 rounded border border-border bg-transparent text-center text-[10px] py-1 font-mono focus:outline-none focus:border-primary w-12 min-w-0"
              value={riskPct}
              onChange={e => setRiskPct(e.target.value)}
              placeholder="custom"
            />
          </div>
          {availCapital != null && riskBudget != null && (
            <p className="text-[10px] text-muted-foreground">
              Max risk: <span className="font-mono text-foreground">{fmtINR(riskBudget)}</span>
            </p>
          )}
        </div>

        {/* Stop loss input */}
        <div className="space-y-1.5">
          <Label className="text-xs flex items-center gap-1">
            <TrendingDown className="h-3 w-3 text-rose-400" />
            Stop Loss price
          </Label>
          <Input
            className="h-8 font-mono text-sm"
            type="number"
            step="0.05"
            placeholder={stopLoss ? stopLoss.toFixed(2) : "Enter stop price"}
            value={customStop}
            onChange={e => setCustomStop(e.target.value)}
          />
          {stopPrice && (
            <p className="text-[10px] text-muted-foreground">
              Risk/share: <span className="font-mono text-rose-400">
                {fmtINR(Math.abs(currentPrice - stopPrice))}
              </span>
              {" "}({((Math.abs(currentPrice - stopPrice) / currentPrice) * 100).toFixed(2)}%)
            </p>
          )}
        </div>

        {/* Position sizing result */}
        {suggestedQty != null && (
          <div className={`rounded-lg p-3 space-y-2 border text-xs ${
            isOverRisk
              ? "border-rose-500/40 bg-rose-950/20"
              : "border-blue-500/30 bg-blue-950/20"
          }`}>
            <div className="flex items-center gap-1.5 font-semibold text-sm">
              <Calculator className="h-3.5 w-3.5 text-blue-400" />
              Suggested Position Size
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <p className="text-muted-foreground">Qty</p>
                <p className="font-mono font-bold text-base text-blue-400">{suggestedQty}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Order Value</p>
                <p className="font-mono font-bold text-base">{fmtINR(suggestedValue ?? 0)}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Max Loss</p>
                <p className="font-mono text-rose-400">{fmtINR(orderRisk ?? 0)}</p>
              </div>
              <div>
                <p className="text-muted-foreground">% of Capital</p>
                <p className="font-mono">
                  {availCapital ? ((suggestedValue! / availCapital) * 100).toFixed(1) : "—"}%
                </p>
              </div>
            </div>
            {isOverRisk && (
              <div className="flex items-center gap-1.5 text-rose-400 border-t border-rose-500/30 pt-2 mt-1">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                <span>Exceeds your {riskPct}% risk limit</span>
              </div>
            )}
          </div>
        )}

        {/* No stop = no sizing */}
        {!stopPrice && (
          <p className="text-[10px] text-muted-foreground text-center">
            Set a stop loss price to calculate safe position sizing.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
