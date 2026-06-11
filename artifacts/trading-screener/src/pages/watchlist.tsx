import React, { useState, useRef, useCallback, useMemo } from "react";
import { useGetWatchlist, useRemoveFromWatchlist } from "@workspace/api-client-react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { getGetWatchlistQueryKey } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Link } from "wouter";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Trash2, RefreshCw, Bell, BellOff, BellRing,
  TrendingUp, TrendingDown, Zap, Rocket, Clock,
  Loader2, Upload, X, ChevronRight, ExternalLink, Info, BarChart2,
  ArrowUpDown, Trophy, Percent,
} from "lucide-react";
import { toast } from "sonner";
import { useNotificationPermission } from "@/hooks/use-notification-permission";
import { useWatchlistAlerts } from "@/hooks/use-watchlist-alerts";
import { MarketRegimeBanner } from "@/components/market-regime-banner";
import { AreaChart, Area, ResponsiveContainer, YAxis, Tooltip } from "recharts";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

// ─── Types ─────────────────────────────────────────────────────────────────

type FairValueData = {
  fairValue: number | null;
  upsidePct: number | null;
  pe: number | null;
  dividendYield: number | null;
  marketCap: number | null;
};

type SortKey = "default" | "upside" | "plPct" | "changePct" | "signal";

// ─── Sector colours ─────────────────────────────────────────────────────────

const SECTOR_COLORS: Record<string, string> = {
  IT: "from-blue-500 to-indigo-600",
  Banking: "from-emerald-500 to-teal-600",
  NBFC: "from-cyan-500 to-blue-600",
  Energy: "from-orange-500 to-red-600",
  Auto: "from-yellow-500 to-amber-600",
  Pharma: "from-purple-500 to-violet-600",
  FMCG: "from-pink-500 to-rose-600",
  Metals: "from-gray-400 to-slate-600",
  Infra: "from-lime-500 to-green-600",
  Chemicals: "from-teal-500 to-cyan-600",
  Telecom: "from-violet-500 to-purple-600",
  Retail: "from-fuchsia-500 to-pink-600",
  Power: "from-amber-400 to-yellow-600",
  Other: "from-slate-500 to-gray-600",
};

function sectorGradient(sector?: string) {
  return SECTOR_COLORS[sector ?? "Other"] ?? SECTOR_COLORS.Other;
}

// ─── Symbol avatar ──────────────────────────────────────────────────────────

function SymbolAvatar({ symbol, sector }: { symbol: string; sector?: string }) {
  return (
    <div
      className={`w-10 h-10 rounded-full bg-gradient-to-br ${sectorGradient(sector)} flex items-center justify-center shrink-0 text-white font-bold text-sm shadow`}
    >
      {symbol.slice(0, 2)}
    </div>
  );
}

// ─── Mini sparkline ──────────────────────────────────────────────────────────

let _sparkId = 0;
function MiniSparkline({
  data,
  positive,
  id,
  height = 40,
  width = "w-28",
}: {
  data: { close: number }[];
  positive: boolean;
  id?: string;
  height?: number;
  width?: string;
}) {
  const uid = React.useRef(`sg-${++_sparkId}`).current;
  const gradId = id ? `sg-${id}-${String(positive)}` : uid;

  if (!data || data.length < 2) {
    return (
      <div
        className={`${width} flex items-center justify-center text-[10px] text-muted-foreground`}
        style={{ height }}
      >
        No data
      </div>
    );
  }
  const min = Math.min(...data.map((d) => d.close));
  const max = Math.max(...data.map((d) => d.close));
  const color = positive ? "#22c55e" : "#ef4444";

  return (
    <div className={width} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 2, right: 0, left: 0, bottom: 2 }}>
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={color} stopOpacity={0.3} />
              <stop offset="95%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <YAxis domain={[min * 0.998, max * 1.002]} hide />
          <Tooltip contentStyle={{ display: "none" }} cursor={false} />
          <Area
            type="monotone"
            dataKey="close"
            stroke={color}
            strokeWidth={1.5}
            fill={`url(#${gradId})`}
            dot={false}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

// ─── Signal pill ─────────────────────────────────────────────────────────────

function SignalPill({ type, rsi }: { type: string | null; rsi: number | null }) {
  if (type === "BULLISH")
    return (
      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
        BULL
      </span>
    );
  if (type === "BEARISH")
    return (
      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-400 border border-rose-500/30">
        BEAR
      </span>
    );
  if (rsi !== null) {
    if (rsi < 35)
      return (
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 border border-amber-500/30">
          OS
        </span>
      );
    if (rsi > 65)
      return (
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-400 border border-violet-500/30">
          OB
        </span>
      );
  }
  return <span className="text-[10px] text-muted-foreground">—</span>;
}

// ─── Alert dialog button ─────────────────────────────────────────────────────

function AlertButton({
  symbol,
  currentPrice,
  iconOnly = false,
}: {
  symbol: string;
  currentPrice: number;
  iconOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState("");
  const [condition, setCondition] = useState<"ABOVE" | "BELOW">("ABOVE");

  const mutation = useMutation({
    mutationFn: async (payload: {
      symbol: string;
      targetPrice: number;
      condition: "ABOVE" | "BELOW";
    }) => {
      const r = await fetch(`${BASE}/api/alerts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Failed");
      return d;
    },
    onSuccess: () => {
      toast.success(`Alert set for ${symbol} at ₹${price}`);
      setOpen(false);
      setPrice("");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const handleOpen = (e: React.MouseEvent) => {
    e.stopPropagation();
    setPrice(currentPrice.toFixed(2));
    setCondition("ABOVE");
    setOpen(true);
  };

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7 text-muted-foreground hover:text-amber-400"
        onClick={handleOpen}
        title="Set price alert"
      >
        <Bell className="h-3.5 w-3.5" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-sm" onClick={(e) => e.stopPropagation()}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-amber-400" />
              Set Alert — {symbol}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="flex items-center justify-between text-sm text-muted-foreground">
              <span>Current price</span>
              <span className="font-mono font-medium text-foreground">
                ₹{currentPrice.toFixed(2)}
              </span>
            </div>
            <div className="space-y-1.5">
              <Label>Condition</Label>
              <Select
                value={condition}
                onValueChange={(v) => setCondition(v as "ABOVE" | "BELOW")}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ABOVE">Price goes ABOVE</SelectItem>
                  <SelectItem value="BELOW">Price goes BELOW</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Target price (₹)</Label>
              <Input
                type="number"
                placeholder="e.g. 1500.00"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                step="0.05"
              />
            </div>
            {price && parseFloat(price) > 0 && (
              <div
                className={`text-xs px-3 py-2 rounded-md ${
                  condition === "ABOVE"
                    ? "bg-emerald-950/40 text-emerald-400 border border-emerald-500/20"
                    : "bg-rose-950/40 text-rose-400 border border-rose-500/20"
                }`}
              >
                Alert when {symbol} goes {condition} ₹{parseFloat(price).toFixed(2)}{" "}
                ({condition === "ABOVE" ? "+" : ""}
                {(((parseFloat(price) - currentPrice) / currentPrice) * 100).toFixed(1)}% from
                current)
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                const p = parseFloat(price);
                if (!p || p <= 0) {
                  toast.error("Enter a valid price");
                  return;
                }
                mutation.mutate({ symbol, targetPrice: p, condition });
              }}
              disabled={mutation.isPending || !price || parseFloat(price) <= 0}
              className="gap-2"
            >
              {mutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Bell className="h-4 w-4" />
              )}
              Set Alert
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ─── Broker import dialog ────────────────────────────────────────────────────

function BrokerImportDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [broker, setBroker] = useState("zerodha");
  const [csvText, setCsvText] = useState("");
  const [result, setResult] = useState<null | {
    imported: number;
    skipped: number;
    notFound: number;
    importedSymbols: string[];
    notFoundSymbols: string[];
  }>(null);
  const [importing, setImporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => setCsvText((ev.target?.result as string) ?? "");
    reader.readAsText(file);
  };

  const handleImport = async () => {
    if (!csvText.trim()) {
      toast.error("Paste or upload a CSV first");
      return;
    }
    setImporting(true);
    try {
      const r = await fetch(`${BASE}/api/watchlist/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv: csvText, broker }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Import failed");
      setResult(d);
      queryClient.invalidateQueries({ queryKey: getGetWatchlistQueryKey() });
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Import failed");
    } finally {
      setImporting(false);
    }
  };

  const handleClose = () => {
    setCsvText("");
    setResult(null);
    setBroker("zerodha");
    onClose();
  };

  const BROKER_INSTRUCTIONS: Record<string, { title: string; steps: string[] }> = {
    zerodha: {
      title: "Zerodha Console",
      steps: [
        "Go to console.zerodha.com → Portfolio → Holdings",
        "Click 'Download' icon (top right) → Export as CSV",
        "Upload the downloaded file below",
      ],
    },
    groww: {
      title: "Groww",
      steps: [
        "Go to groww.in → Stocks → Portfolio",
        "Click 'Download' → Holdings CSV",
        "Upload the downloaded file below",
      ],
    },
    angel: {
      title: "Angel One",
      steps: [
        "Open Angel One app → Portfolio → More",
        "Tap 'Export Holdings' → Download CSV",
        "Upload the downloaded file below",
      ],
    },
    upstox: {
      title: "Upstox",
      steps: [
        "Go to upstox.com → Portfolio",
        "Click 'Download' at the top → Holdings CSV",
        "Upload the downloaded file below",
      ],
    },
    manual: {
      title: "Manual CSV",
      steps: [
        "Create a CSV with columns: Symbol, Quantity, Avg Price",
        "e.g.  TCS, 10, 3200",
        "Paste the CSV text or upload the file",
      ],
    },
  };
  const instr = BROKER_INSTRUCTIONS[broker];

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Upload className="h-4 w-4 text-primary" />
            Import Portfolio from Broker
          </DialogTitle>
          <DialogDescription>
            Import your holdings CSV to add stocks to your watchlist.
          </DialogDescription>
        </DialogHeader>
        {result ? (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div className="text-center p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                <div className="text-2xl font-bold text-emerald-400">{result.imported}</div>
                <div className="text-xs text-muted-foreground mt-1">Added</div>
              </div>
              <div className="text-center p-3 rounded-lg bg-muted border border-border">
                <div className="text-2xl font-bold text-foreground">{result.skipped}</div>
                <div className="text-xs text-muted-foreground mt-1">Already watched</div>
              </div>
              <div className="text-center p-3 rounded-lg bg-amber-500/10 border border-amber-500/20">
                <div className="text-2xl font-bold text-amber-400">{result.notFound}</div>
                <div className="text-xs text-muted-foreground mt-1">Not found</div>
              </div>
            </div>
            {result.importedSymbols.length > 0 && (
              <div className="text-sm">
                <p className="text-muted-foreground mb-1">Added to watchlist:</p>
                <div className="flex flex-wrap gap-1.5">
                  {result.importedSymbols.map((s) => (
                    <Badge
                      key={s}
                      className="bg-emerald-500/20 text-emerald-300 border-emerald-500/30 border"
                    >
                      {s}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
            {result.notFoundSymbols.length > 0 && (
              <div className="text-sm">
                <p className="text-muted-foreground mb-1">Not in universe (skipped):</p>
                <div className="flex flex-wrap gap-1.5">
                  {result.notFoundSymbols.map((s) => (
                    <Badge key={s} variant="outline" className="text-amber-400 border-amber-500/30">
                      {s}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
            <DialogFooter>
              <Button onClick={handleClose}>Done</Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Broker</Label>
              <Select value={broker} onValueChange={setBroker}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="zerodha">Zerodha / Kite</SelectItem>
                  <SelectItem value="groww">Groww</SelectItem>
                  <SelectItem value="angel">Angel One</SelectItem>
                  <SelectItem value="upstox">Upstox</SelectItem>
                  <SelectItem value="manual">Manual CSV</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="rounded-lg bg-muted/50 border border-border p-3 space-y-1.5">
              <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <Info className="h-3.5 w-3.5 text-primary" />
                How to export from {instr.title}
              </p>
              <ol className="space-y-1">
                {instr.steps.map((s, i) => (
                  <li key={i} className="text-xs text-muted-foreground flex gap-2">
                    <span className="text-primary font-bold shrink-0">{i + 1}.</span>
                    {s}
                  </li>
                ))}
              </ol>
            </div>
            <div className="space-y-1.5">
              <Label>Upload CSV file</Label>
              <div
                className="border border-dashed border-border rounded-lg p-4 text-center cursor-pointer hover:border-primary/50 hover:bg-muted/30 transition-colors"
                onClick={() => fileRef.current?.click()}
              >
                <Upload className="h-6 w-6 mx-auto mb-2 text-muted-foreground" />
                <p className="text-sm text-muted-foreground">Click to upload CSV file</p>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".csv,.txt"
                  className="hidden"
                  onChange={handleFile}
                />
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="flex-1 h-px bg-border" />
              <span className="text-xs text-muted-foreground">or paste CSV text</span>
              <div className="flex-1 h-px bg-border" />
            </div>
            <div className="space-y-1.5">
              <textarea
                className="w-full h-24 text-xs font-mono rounded-md border border-input bg-background px-3 py-2 resize-none focus:outline-none focus:ring-1 focus:ring-ring placeholder:text-muted-foreground"
                placeholder={`Paste your CSV here...\ne.g.\nSymbol,Quantity,Avg Cost\nTCS,10,3200\nINFY,25,1450`}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={handleClose}>
                Cancel
              </Button>
              <Button
                onClick={handleImport}
                disabled={importing || !csvText.trim()}
                className="gap-2"
              >
                {importing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                Import Holdings
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ─── Portfolio summary strip ─────────────────────────────────────────────────

function PortfolioSummary({
  items,
  fairValues,
}: {
  items: any[];
  fairValues: Record<string, FairValueData>;
}) {
  if (items.length === 0) return null;

  const plPcts = items.map((i) => ((i.currentPrice - i.addedPrice) / i.addedPrice) * 100);
  const avgPlPct = plPcts.reduce((a, b) => a + b, 0) / plPcts.length;
  const gainers = plPcts.filter((p) => p > 0).length;
  const losers = plPcts.filter((p) => p < 0).length;

  const best = items.reduce(
    (a, b) =>
      (b.currentPrice - b.addedPrice) / b.addedPrice >
      (a.currentPrice - a.addedPrice) / a.addedPrice
        ? b
        : a,
    items[0]
  );
  const worst = items.reduce(
    (a, b) =>
      (b.currentPrice - b.addedPrice) / b.addedPrice <
      (a.currentPrice - a.addedPrice) / a.addedPrice
        ? b
        : a,
    items[0]
  );

  const upsideValues = items
    .map((i) => {
      const fv = fairValues[i.symbol];
      const target = fv?.fairValue ?? i.targetMeanPrice ?? null;
      return target && i.currentPrice
        ? ((target - i.currentPrice) / i.currentPrice) * 100
        : null;
    })
    .filter((u): u is number => u !== null);
  const avgUpside =
    upsideValues.length > 0
      ? upsideValues.reduce((a, b) => a + b, 0) / upsideValues.length
      : null;

  const todayChangePcts = items.map((i) => i.changePct);
  const todayAvg = todayChangePcts.reduce((a, b) => a + b, 0) / todayChangePcts.length;

  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
      {/* Avg P&L */}
      <div className="rounded-xl border border-border bg-card px-4 py-3">
        <div className="text-[10px] text-muted-foreground mb-1 uppercase tracking-wide font-medium">
          Avg P&amp;L (since added)
        </div>
        <div className={`text-xl font-bold ${avgPlPct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
          {avgPlPct >= 0 ? "+" : ""}
          {avgPlPct.toFixed(1)}%
        </div>
        <div className="text-[11px] text-muted-foreground mt-1">
          {gainers}↑ {losers}↓ {items.length - gainers - losers}=
        </div>
      </div>

      {/* Today's avg change */}
      <div className="rounded-xl border border-border bg-card px-4 py-3">
        <div className="text-[10px] text-muted-foreground mb-1 uppercase tracking-wide font-medium">
          Today's avg
        </div>
        <div
          className={`text-xl font-bold ${todayAvg >= 0 ? "text-emerald-400" : "text-rose-400"}`}
        >
          {todayAvg >= 0 ? "+" : ""}
          {todayAvg.toFixed(2)}%
        </div>
        <div className="text-[11px] text-muted-foreground mt-1">across {items.length} stocks</div>
      </div>

      {/* Avg upside to fair value */}
      <div className="rounded-xl border border-border bg-card px-4 py-3">
        <div className="text-[10px] text-muted-foreground mb-1 uppercase tracking-wide font-medium flex items-center gap-1">
          <Percent className="h-3 w-3" />
          Avg upside
        </div>
        {avgUpside !== null ? (
          <>
            <div
              className={`text-xl font-bold ${avgUpside >= 0 ? "text-emerald-400" : "text-rose-400"}`}
            >
              {avgUpside >= 0 ? "+" : ""}
              {avgUpside.toFixed(1)}%
            </div>
            <div className="text-[11px] text-muted-foreground mt-1">
              to analyst target ({upsideValues.length} stocks)
            </div>
          </>
        ) : (
          <div className="text-xl font-bold text-muted-foreground">—</div>
        )}
      </div>

      {/* Best / worst */}
      <div className="rounded-xl border border-border bg-card px-4 py-3">
        <div className="text-[10px] text-muted-foreground mb-1 uppercase tracking-wide font-medium flex items-center gap-1">
          <Trophy className="h-3 w-3" />
          Best / Worst
        </div>
        <div className="space-y-1">
          <div className="flex items-center gap-1.5">
            <TrendingUp className="h-3 w-3 text-emerald-400 shrink-0" />
            <span className="text-xs font-semibold">{best.symbol}</span>
            <span className="text-xs text-emerald-400 ml-auto">
              +
              {(((best.currentPrice - best.addedPrice) / best.addedPrice) * 100).toFixed(1)}%
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <TrendingDown className="h-3 w-3 text-rose-400 shrink-0" />
            <span className="text-xs font-semibold">{worst.symbol}</span>
            <span className="text-xs text-rose-400 ml-auto">
              {(((worst.currentPrice - worst.addedPrice) / worst.addedPrice) * 100).toFixed(1)}%
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Detail side panel ────────────────────────────────────────────────────────

function DetailPanel({
  item,
  sparkline,
  alerts,
  fairValue,
  onClose,
  onRemove,
}: {
  item: any;
  sparkline: { date: string; close: number }[];
  alerts: any[];
  fairValue?: FairValueData | null;
  onClose: () => void;
  onRemove: () => void;
}) {
  const plValue = item.currentPrice - item.addedPrice;
  const plPct = (plValue / item.addedPrice) * 100;
  const positive = plPct >= 0;
  const changePos = item.changePct >= 0;
  const ind = item.indicators ?? {};

  const recentAlerts = alerts.filter(
    (a) =>
      a.symbol === item.symbol &&
      Date.now() - new Date(a.timestamp).getTime() < 24 * 60 * 60 * 1000
  );

  const targetPrice = item.targetMeanPrice ?? fairValue?.fairValue ?? null;
  const upsidePct =
    targetPrice && item.currentPrice
      ? ((targetPrice - item.currentPrice) / item.currentPrice) * 100
      : fairValue?.upsidePct ?? null;

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center gap-3 p-4 border-b border-border">
        <SymbolAvatar symbol={item.symbol} sector={item.sector} />
        <div className="flex-1 min-w-0">
          <div className="font-bold text-base">{item.symbol}</div>
          <div className="text-xs text-muted-foreground truncate">{item.name}</div>
        </div>
        <button onClick={onClose} className="text-muted-foreground hover:text-foreground p-1">
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Price strip */}
      <div className="px-4 py-3 bg-muted/30 border-b border-border">
        <div className="flex items-end justify-between">
          <div>
            <span className="text-2xl font-bold font-mono">₹{item.currentPrice.toFixed(2)}</span>
            <span
              className={`ml-2 text-sm font-semibold ${changePos ? "text-emerald-400" : "text-rose-400"}`}
            >
              {changePos ? "+" : ""}
              {item.changePct.toFixed(2)}%
            </span>
          </div>
          <div className="text-right">
            <div className="text-xs text-muted-foreground">Since added</div>
            <div
              className={`text-sm font-bold ${positive ? "text-emerald-400" : "text-rose-400"}`}
            >
              {positive ? "+" : ""}₹{plValue.toFixed(2)} ({positive ? "+" : ""}
              {plPct.toFixed(2)}%)
            </div>
          </div>
        </div>
      </div>

      {/* 3M sparkline */}
      {sparkline.length >= 2 && (
        <div className="px-4 pt-3 pb-1">
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs text-muted-foreground font-medium">3M Price</span>
            <span className="text-xs text-muted-foreground">
              {sparkline[0]?.date?.slice(0, 10)} → today
            </span>
          </div>
          <MiniSparkline data={sparkline} positive={positive} height={80} width="w-full" />
        </div>
      )}

      {/* Tabs */}
      <Tabs defaultValue="overview" className="flex-1 flex flex-col min-h-0">
        <TabsList className="mx-4 mt-2 mb-0 justify-start bg-transparent border-b border-border rounded-none h-auto p-0 gap-4">
          <TabsTrigger
            value="overview"
            className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent pb-2 text-xs"
          >
            Overview
          </TabsTrigger>
          <TabsTrigger
            value="alerts"
            className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent pb-2 text-xs"
          >
            Alerts{" "}
            {recentAlerts.length > 0 && (
              <span className="ml-1 px-1 py-0 rounded-full text-[9px] bg-amber-500 text-black font-bold">
                {recentAlerts.length}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger
            value="technicals"
            className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent pb-2 text-xs"
          >
            Technicals
          </TabsTrigger>
        </TabsList>

        {/* ── Overview tab ── */}
        <TabsContent value="overview" className="flex-1 overflow-y-auto p-4 space-y-3 mt-0">
          <div className="grid grid-cols-2 gap-2">
            {[
              { label: "Added Price", value: `₹${item.addedPrice.toFixed(2)}` },
              { label: "Exchange", value: item.exchange ?? "NSE" },
              { label: "Sector", value: item.sector ?? "—" },
              { label: "Signal", value: item.signalType ?? "Neutral" },
            ].map(({ label, value }) => (
              <div key={label} className="rounded-md bg-muted/40 border border-border p-2.5">
                <div className="text-[10px] text-muted-foreground mb-0.5">{label}</div>
                <div className="text-sm font-semibold">{value}</div>
              </div>
            ))}
          </div>

          {/* Valuation */}
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">
              Valuation
            </p>
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-md bg-muted/40 border border-border p-2">
                <div className="text-[9px] text-muted-foreground">Fair Value (analyst)</div>
                <div
                  className={`text-sm font-bold ${
                    targetPrice && targetPrice > item.currentPrice
                      ? "text-emerald-400"
                      : targetPrice
                      ? "text-rose-400"
                      : "text-muted-foreground"
                  }`}
                >
                  {targetPrice ? `₹${targetPrice.toFixed(2)}` : "—"}
                </div>
              </div>
              <div className="rounded-md bg-muted/40 border border-border p-2">
                <div className="text-[9px] text-muted-foreground">Upside to target</div>
                <div
                  className={`text-sm font-bold ${
                    upsidePct !== null && upsidePct >= 0
                      ? "text-emerald-400"
                      : upsidePct !== null
                      ? "text-rose-400"
                      : "text-muted-foreground"
                  }`}
                >
                  {upsidePct !== null
                    ? `${upsidePct >= 0 ? "+" : ""}${upsidePct.toFixed(1)}%`
                    : "—"}
                </div>
              </div>
              <div className="rounded-md bg-muted/40 border border-border p-2">
                <div className="text-[9px] text-muted-foreground">Trailing PE</div>
                <div className="text-sm font-bold">
                  {fairValue?.pe != null ? Number(fairValue.pe).toFixed(1) : "—"}
                </div>
              </div>
              <div className="rounded-md bg-muted/40 border border-border p-2">
                <div className="text-[9px] text-muted-foreground">Div. Yield</div>
                <div className="text-sm font-bold">
                  {fairValue?.dividendYield != null
                    ? `${Number(fairValue.dividendYield).toFixed(1)}%`
                    : "—"}
                </div>
              </div>
            </div>
          </div>

          {/* Indicators quick view */}
          {ind.rsi14 !== null && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">
                Indicators
              </p>
              <div className="grid grid-cols-3 gap-2">
                {ind.rsi14 !== null && (
                  <div className="rounded-md bg-muted/40 border border-border p-2 text-center">
                    <div className="text-[9px] text-muted-foreground">RSI 14</div>
                    <div
                      className={`text-sm font-bold ${
                        ind.rsi14 < 35
                          ? "text-amber-400"
                          : ind.rsi14 > 65
                          ? "text-violet-400"
                          : "text-foreground"
                      }`}
                    >
                      {ind.rsi14.toFixed(1)}
                    </div>
                  </div>
                )}
                {ind.macdLine !== null && (
                  <div className="rounded-md bg-muted/40 border border-border p-2 text-center">
                    <div className="text-[9px] text-muted-foreground">MACD</div>
                    <div
                      className={`text-sm font-bold ${
                        (ind.macdLine ?? 0) > 0 ? "text-emerald-400" : "text-rose-400"
                      }`}
                    >
                      {(ind.macdLine ?? 0).toFixed(2)}
                    </div>
                  </div>
                )}
                {ind.adx14 !== null && (
                  <div className="rounded-md bg-muted/40 border border-border p-2 text-center">
                    <div className="text-[9px] text-muted-foreground">ADX</div>
                    <div className="text-sm font-bold">{(ind.adx14 ?? 0).toFixed(1)}</div>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex gap-2 pt-1">
            <Link href={`/stocks/${item.symbol}`} className="flex-1">
              <Button variant="outline" size="sm" className="w-full gap-2 text-xs">
                <ExternalLink className="h-3.5 w-3.5" />
                Full Analysis
              </Button>
            </Link>
            <AlertButton symbol={item.symbol} currentPrice={item.currentPrice} />
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-muted-foreground hover:text-destructive"
              onClick={onRemove}
              title="Remove from watchlist"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </TabsContent>

        {/* ── Alerts tab ── */}
        <TabsContent value="alerts" className="flex-1 overflow-y-auto p-4 mt-0">
          {recentAlerts.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-32 text-center text-muted-foreground">
              <Bell className="h-8 w-8 mb-2 opacity-25" />
              <p className="text-xs">No alerts in the last 24h</p>
            </div>
          ) : (
            <div className="space-y-2">
              {recentAlerts.map((a, i) => (
                <div
                  key={i}
                  className="rounded-md bg-muted/40 border border-border p-3 text-xs"
                >
                  <div className="flex items-center gap-2 mb-1">
                    <span className="font-semibold">{a.alertType}</span>
                    <span className="text-muted-foreground">
                      {new Date(a.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                  <p className="text-muted-foreground">{a.body}</p>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        {/* ── Technicals tab ── */}
        <TabsContent value="technicals" className="flex-1 overflow-y-auto p-4 mt-0">
          <div className="grid grid-cols-2 gap-2">
            {[
              { label: "EMA 20", value: ind.ema20 },
              { label: "EMA 50", value: ind.ema50 },
              { label: "EMA 200", value: ind.ema200 },
              { label: "BB Upper", value: ind.bbUpper },
              { label: "BB Middle", value: ind.bbMiddle },
              { label: "BB Lower", value: ind.bbLower },
              { label: "ATR 14", value: ind.atr14 },
              { label: "Vol Ratio", value: ind.volumeRatio },
              { label: "Stoch K", value: ind.stochK },
              { label: "Stoch D", value: ind.stochD },
            ]
              .filter(({ value }) => value !== null && value !== undefined)
              .map(({ label, value }) => (
                <div key={label} className="rounded-md bg-muted/40 border border-border p-2">
                  <div className="text-[9px] text-muted-foreground mb-0.5">{label}</div>
                  <div className="text-sm font-mono">
                    {typeof value === "number" ? value.toFixed(2) : "—"}
                  </div>
                </div>
              ))}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}

// ─── Time-ago helper ──────────────────────────────────────────────────────────

function timeAgo(ts: string): string {
  const diff = Date.now() - new Date(ts).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  return `${Math.floor(m / 60)}h ${m % 60}m ago`;
}

// ─── Watchlist row ────────────────────────────────────────────────────────────

function WatchlistRow({
  item,
  sparkline,
  hasAlert,
  isSelected,
  fairValue,
  onSelect,
  onRemove,
}: {
  item: any;
  sparkline: { date: string; close: number }[];
  hasAlert: boolean;
  isSelected: boolean;
  fairValue?: FairValueData | null;
  onSelect: () => void;
  onRemove: (e: React.MouseEvent) => void;
}) {
  const plPct = ((item.currentPrice - item.addedPrice) / item.addedPrice) * 100;
  const changePos = item.changePct >= 0;
  const plPos = plPct >= 0;

  const spark7 = sparkline.slice(-7);
  const change7d =
    spark7.length >= 2
      ? ((spark7[spark7.length - 1].close - spark7[0].close) / spark7[0].close) * 100
      : null;
  const change3m =
    sparkline.length >= 2
      ? ((sparkline[sparkline.length - 1].close - sparkline[0].close) / sparkline[0].close) * 100
      : null;

  const target = fairValue?.fairValue ?? item.targetMeanPrice ?? null;
  const upside =
    target && item.currentPrice
      ? ((target - item.currentPrice) / item.currentPrice) * 100
      : fairValue?.upsidePct ?? null;

  return (
    <div
      className={`flex items-center gap-3 px-4 py-3 cursor-pointer border-b border-border/50 hover:bg-muted/30 transition-colors ${
        isSelected ? "bg-muted/50 border-l-2 border-l-primary" : ""
      } ${hasAlert ? "bg-amber-500/5" : ""}`}
      onClick={onSelect}
    >
      {/* Avatar */}
      <SymbolAvatar symbol={item.symbol} sector={item.sector} />

      {/* Symbol + name + signal */}
      <div className="min-w-0 w-32 shrink-0">
        <div className="flex items-center gap-1.5">
          <span className="font-semibold text-sm">{item.symbol}</span>
          {hasAlert && (
            <span className="text-[8px] font-bold px-1 py-0.5 rounded bg-amber-500/20 text-amber-400 border border-amber-500/30 animate-pulse">
              ALERT
            </span>
          )}
        </div>
        <div className="text-[11px] text-muted-foreground truncate">{item.name}</div>
        <div className="flex items-center gap-1.5 mt-0.5">
          <SignalPill type={item.signalType} rsi={item.indicators?.rsi14} />
        </div>
      </div>

      {/* 7D / 3M performance */}
      <div className="w-20 shrink-0 hidden sm:block">
        <div className="flex flex-col gap-0.5">
          {change7d !== null ? (
            <div className="flex items-center gap-1">
              <span className="text-[9px] text-muted-foreground w-5">7D</span>
              <span
                className={`text-xs font-semibold ${change7d >= 0 ? "text-emerald-400" : "text-rose-400"}`}
              >
                {change7d >= 0 ? "+" : ""}
                {change7d.toFixed(1)}%
              </span>
            </div>
          ) : null}
          {change3m !== null ? (
            <div className="flex items-center gap-1">
              <span className="text-[9px] text-muted-foreground w-5">3M</span>
              <span
                className={`text-xs font-semibold ${change3m >= 0 ? "text-emerald-400" : "text-rose-400"}`}
              >
                {change3m >= 0 ? "+" : ""}
                {change3m.toFixed(1)}%
              </span>
            </div>
          ) : null}
        </div>
      </div>

      {/* Sparkline */}
      <div className="shrink-0 hidden md:block">
        <MiniSparkline data={sparkline} positive={plPos} id={item.symbol} />
      </div>

      {/* Upside to fair value */}
      <div className="w-24 shrink-0 hidden lg:flex flex-col items-end text-right">
        <span
          className={`text-xs font-semibold ${
            upside !== null && upside >= 0 ? "text-emerald-400" : "text-rose-400"
          }`}
        >
          {upside !== null ? `${upside >= 0 ? "+" : ""}${upside.toFixed(1)}%` : "—"}
        </span>
        <span className="text-[10px] text-muted-foreground">vs fair value</span>
      </div>

      {/* Price & P&L */}
      <div className="flex-1 min-w-0 text-right hidden sm:block">
        <div className="font-mono text-sm font-semibold">₹{item.currentPrice.toFixed(2)}</div>
        <div
          className={`text-[11px] font-semibold ${changePos ? "text-emerald-400" : "text-rose-400"}`}
        >
          {changePos ? "+" : ""}
          {item.changePct.toFixed(2)}% today
        </div>
        <div className={`text-[10px] ${plPos ? "text-emerald-400/80" : "text-rose-400/80"}`}>
          P&L: {plPos ? "+" : ""}
          {plPct.toFixed(1)}%
        </div>
      </div>

      {/* Actions — click area isolated so row click still works */}
      <div
        className="flex items-center gap-0.5 shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <AlertButton symbol={item.symbol} currentPrice={item.currentPrice} />
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-muted-foreground hover:text-destructive"
          onClick={onRemove}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
        <ChevronRight
          className={`h-4 w-4 text-muted-foreground transition-transform ${isSelected ? "rotate-90 text-primary" : ""}`}
        />
      </div>
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function Watchlist() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useGetWatchlist({
    query: { refetchInterval: 30_000, staleTime: 15_000 },
  });
  const removeFromWatchlist = useRemoveFromWatchlist();
  const { permission, request: requestPermission } = useNotificationPermission();
  const [checking, setChecking] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("default");

  const { alerts, unreadCount, clearUnread, clearAll } = useWatchlistAlerts({
    enabled: true,
  });

  const { data: historyData, refetch: refetchHistory } = useQuery<{ alerts: any[] }>({
    queryKey: ["watchlist-alert-history"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/watchlist/alerts/history`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
  });

  const { data: sparklines } = useQuery<Record<string, { date: string; close: number }[]>>({
    queryKey: ["watchlist-sparklines"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/watchlist/sparklines`);
      if (!r.ok) return {};
      return r.json();
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
    enabled: (data?.items?.length ?? 0) > 0,
  });

  const { data: fairValues } = useQuery<Record<string, FairValueData>>({
    queryKey: ["watchlist-fair-values", data?.items?.map((i) => i.symbol).join(",") ?? ""],
    queryFn: async () => {
      const entries = await Promise.all(
        (data?.items ?? []).map(async (item) => {
          try {
            const r = await fetch(`${BASE}/api/watchlist/fair-value/${item.symbol}`);
            if (!r.ok) return [item.symbol, null] as const;
            return [item.symbol, await r.json()] as const;
          } catch {
            return [item.symbol, null] as const;
          }
        })
      );
      return Object.fromEntries(entries) as Record<string, FairValueData>;
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
    enabled: (data?.items?.length ?? 0) > 0,
  });

  const combinedAlerts = [
    ...alerts,
    ...(historyData?.alerts ?? []).filter(
      (h) => !alerts.some((a) => a.timestamp === h.timestamp && a.symbol === h.symbol)
    ),
  ].slice(0, 50);

  const handleRemove = useCallback(
    (id: number, symbol: string, e?: React.MouseEvent) => {
      e?.stopPropagation();
      removeFromWatchlist.mutate(
        { id },
        {
          onSuccess: () => {
            toast.success(`${symbol} removed from watchlist`);
            queryClient.invalidateQueries({ queryKey: getGetWatchlistQueryKey() });
            queryClient.invalidateQueries({ queryKey: ["watchlist-sparklines"] });
            if (selectedId === id) setSelectedId(null);
          },
          onError: () => toast.error("Failed to remove item"),
        }
      );
    },
    [removeFromWatchlist, queryClient, selectedId]
  );

  const handleCheckNow = async () => {
    setChecking(true);
    try {
      const r = await fetch(`${BASE}/api/watchlist/alerts/check`);
      const d = await r.json();
      if (d.triggered === 0) toast.info("No pullback setups on your watchlist right now.");
      else {
        toast.success(`${d.triggered} alert${d.triggered > 1 ? "s" : ""} fired!`);
        refetchHistory();
      }
    } catch {
      toast.error("Check failed — is the server running?");
    } finally {
      setChecking(false);
    }
  };

  // Search + sort
  const filteredItems = useMemo(() => {
    let items = (data?.items ?? []).filter(
      (item) =>
        !search ||
        item.symbol.toLowerCase().includes(search.toLowerCase()) ||
        item.name?.toLowerCase().includes(search.toLowerCase())
    );

    if (sortKey === "upside") {
      items = [...items].sort((a, b) => {
        const fvA = fairValues?.[a.symbol];
        const fvB = fairValues?.[b.symbol];
        const targetA = fvA?.fairValue ?? a.targetMeanPrice ?? null;
        const targetB = fvB?.fairValue ?? b.targetMeanPrice ?? null;
        const uA = targetA && a.currentPrice ? ((targetA - a.currentPrice) / a.currentPrice) * 100 : -Infinity;
        const uB = targetB && b.currentPrice ? ((targetB - b.currentPrice) / b.currentPrice) * 100 : -Infinity;
        return uB - uA;
      });
    } else if (sortKey === "plPct") {
      items = [...items].sort((a, b) => {
        const pA = ((a.currentPrice - a.addedPrice) / a.addedPrice) * 100;
        const pB = ((b.currentPrice - b.addedPrice) / b.addedPrice) * 100;
        return pB - pA;
      });
    } else if (sortKey === "changePct") {
      items = [...items].sort((a, b) => b.changePct - a.changePct);
    } else if (sortKey === "signal") {
      const rank: Record<string, number> = { BULLISH: 0, BEARISH: 2 };
      items = [...items].sort(
        (a, b) => (rank[a.signalType ?? ""] ?? 1) - (rank[b.signalType ?? ""] ?? 1)
      );
    }

    return items;
  }, [data?.items, search, sortKey, fairValues]);

  const selectedItem = selectedId !== null ? (data?.items ?? []).find((i) => i.id === selectedId) : null;

  return (
    <div className="flex flex-col h-full space-y-4">
      {/* Page header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Watchlist</h1>
          <p className="text-sm text-muted-foreground">
            Watching <span className="text-foreground font-semibold">{data?.total ?? 0}</span>{" "}
            stocks
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Input
            placeholder="Search symbol or name…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8 w-44 text-sm"
          />
          {/* Sort control */}
          <Select value={sortKey} onValueChange={(v) => setSortKey(v as SortKey)}>
            <SelectTrigger className="h-8 w-36 text-xs gap-1">
              <ArrowUpDown className="h-3 w-3 text-muted-foreground shrink-0" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="default">Default order</SelectItem>
              <SelectItem value="upside">Most upside</SelectItem>
              <SelectItem value="plPct">Best P&amp;L</SelectItem>
              <SelectItem value="changePct">Today's gain</SelectItem>
              <SelectItem value="signal">Signal (Bull first)</SelectItem>
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1.5"
            onClick={() => setImportOpen(true)}
          >
            <Upload className="h-3.5 w-3.5" />
            Import
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1.5"
            onClick={handleCheckNow}
            disabled={checking}
          >
            {checking ? (
              <>
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                Checking…
              </>
            ) : (
              <>
                <Zap className="h-3.5 w-3.5" />
                Check Now
              </>
            )}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            onClick={() => queryClient.invalidateQueries({ queryKey: getGetWatchlistQueryKey() })}
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <MarketRegimeBanner />

      {/* Notification banner */}
      {permission !== "granted" && (
        <div
          className={`rounded-lg border px-4 py-3 flex items-center gap-3 ${
            permission === "denied"
              ? "border-rose-500/30 bg-rose-950/20"
              : "border-amber-500/30 bg-amber-950/20"
          }`}
        >
          {permission === "denied" ? (
            <BellOff className="h-4 w-4 text-rose-400 shrink-0" />
          ) : (
            <BellRing className="h-4 w-4 text-amber-400 shrink-0" />
          )}
          <div className="flex-1 min-w-0">
            {permission === "denied" ? (
              <p className="text-sm text-rose-300 font-semibold">
                Notifications blocked — allow them in browser settings
              </p>
            ) : (
              <p className="text-sm text-amber-300 font-semibold">
                Enable push notifications for pullback alerts
              </p>
            )}
          </div>
          {permission !== "denied" && (
            <Button size="sm" className="h-7 text-xs shrink-0" onClick={requestPermission}>
              Enable
            </Button>
          )}
        </div>
      )}

      {/* Portfolio summary */}
      {(data?.items?.length ?? 0) > 0 && (
        <PortfolioSummary items={data!.items} fairValues={fairValues ?? {}} />
      )}

      {/* Main content: list + side panel */}
      <div className="flex gap-4 min-h-0 flex-1">
        {/* Stock list */}
        <div
          className={`flex-1 min-w-0 rounded-xl border border-border overflow-hidden bg-card flex flex-col ${
            selectedItem ? "hidden md:flex" : ""
          }`}
        >
          {/* Column header */}
          <div className="flex items-center gap-3 px-4 py-2 border-b border-border bg-muted/30 text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">
            <div className="w-10 shrink-0" />
            <div className="w-32 shrink-0">Company</div>
            <div className="w-20 shrink-0 hidden sm:block">Performance</div>
            <div className="w-28 shrink-0 hidden md:block">3M Chart</div>
            <div className="w-24 shrink-0 hidden lg:block text-right">Valuation</div>
            <div className="flex-1 text-right hidden sm:block">Price &amp; P&amp;L</div>
            <div className="w-24 shrink-0" />
          </div>

          {/* Rows */}
          <div className="flex-1 overflow-y-auto">
            {isLoading ? (
              Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3 px-4 py-3 border-b border-border/50">
                  <Skeleton className="w-10 h-10 rounded-full" />
                  <div className="flex-1 space-y-1.5">
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-3 w-36" />
                  </div>
                  <Skeleton className="w-28 h-10" />
                  <Skeleton className="w-20 h-8" />
                </div>
              ))
            ) : filteredItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-48 text-center text-muted-foreground">
                <BarChart2 className="h-10 w-10 mb-3 opacity-20" />
                {data?.items?.length === 0 ? (
                  <>
                    <p className="text-sm font-medium">Your watchlist is empty</p>
                    <p className="text-xs mt-1">Add stocks from the Screener or Stocks page</p>
                    <Button
                      size="sm"
                      variant="outline"
                      className="mt-4 gap-2"
                      onClick={() => setImportOpen(true)}
                    >
                      <Upload className="h-3.5 w-3.5" />
                      Import from Broker
                    </Button>
                  </>
                ) : (
                  <p className="text-sm">No stocks match "{search}"</p>
                )}
              </div>
            ) : (
              filteredItems.map((item) => {
                const spark = sparklines?.[item.symbol] ?? [];
                const hasAlert = combinedAlerts.some(
                  (a) =>
                    a.symbol === item.symbol &&
                    Date.now() - new Date(a.timestamp).getTime() < 60 * 60 * 1000
                );
                return (
                  <WatchlistRow
                    key={item.id}
                    item={item}
                    sparkline={spark}
                    hasAlert={hasAlert}
                    fairValue={fairValues?.[item.symbol] ?? null}
                    isSelected={selectedId === item.id}
                    onSelect={() =>
                      setSelectedId((prev) => (prev === item.id ? null : item.id))
                    }
                    onRemove={(e) => handleRemove(item.id, item.symbol, e)}
                  />
                );
              })
            )}
          </div>
        </div>

        {/* Detail panel */}
        {selectedItem && (
          <div className="w-80 xl:w-96 shrink-0 rounded-xl border border-border bg-card overflow-hidden flex flex-col">
            <DetailPanel
              item={selectedItem}
              sparkline={sparklines?.[selectedItem.symbol] ?? []}
              alerts={combinedAlerts}
              fairValue={fairValues?.[selectedItem.symbol] ?? null}
              onClose={() => setSelectedId(null)}
              onRemove={() => handleRemove(selectedItem.id, selectedItem.symbol)}
            />
          </div>
        )}
      </div>

      {/* Alert history */}
      {combinedAlerts.length > 0 && (
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-border">
            <div className="flex items-center gap-2">
              <BellRing className="h-4 w-4 text-amber-400" />
              <span className="font-semibold text-sm">Alert History</span>
              {unreadCount > 0 && (
                <span className="bg-amber-500 text-black text-[10px] font-bold px-1.5 py-0.5 rounded-full">
                  {unreadCount} new
                </span>
              )}
            </div>
            <div className="flex gap-2">
              {unreadCount > 0 && (
                <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={clearUnread}>
                  Mark read
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                className="h-6 text-xs text-muted-foreground"
                onClick={clearAll}
              >
                Clear
              </Button>
            </div>
          </div>
          <div className="divide-y divide-border max-h-48 overflow-y-auto">
            {combinedAlerts.map((alert, i) => (
              <div
                key={`${alert.symbol}-${alert.timestamp}-${i}`}
                className="flex items-start gap-3 px-4 py-2.5 hover:bg-muted/30"
              >
                <div className="shrink-0 mt-0.5">
                  {alert.alertType === "PULLBACK" && (
                    <TrendingUp className="h-3.5 w-3.5 text-amber-400" />
                  )}
                  {alert.alertType === "VWAP_CROSS" && (
                    <Zap className="h-3.5 w-3.5 text-blue-400" />
                  )}
                  {alert.alertType === "BREAKOUT" && (
                    <Rocket className="h-3.5 w-3.5 text-emerald-400" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Link
                      href={`/stocks/${alert.symbol}`}
                      className="font-semibold text-xs hover:underline hover:text-primary"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {alert.symbol}
                    </Link>
                    <span className="text-[10px] text-muted-foreground">{alert.alertType}</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground truncate">{alert.body}</p>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-[10px] font-bold text-emerald-400">Score {alert.score}</div>
                  <div className="text-[9px] text-muted-foreground flex items-center gap-0.5 justify-end mt-0.5">
                    <Clock className="h-2.5 w-2.5" />
                    {timeAgo(alert.timestamp)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <BrokerImportDialog open={importOpen} onClose={() => setImportOpen(false)} />
    </div>
  );
}
