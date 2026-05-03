import React, { useState } from "react";
import { useGetWatchlist, useRemoveFromWatchlist } from "@workspace/api-client-react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { getGetWatchlistQueryKey } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Link } from "wouter";
import { PriceChange } from "@/components/price-change";
import { RsiBadge } from "@/components/rsi-badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Trash2, RefreshCw, Bell, BellOff, BellRing, ShieldCheck,
  TrendingUp, Zap, Rocket, Clock, CheckCircle2, Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { useNotificationPermission } from "@/hooks/use-notification-permission";
import { useWatchlistAlerts } from "@/hooks/use-watchlist-alerts";
import { MarketRegimeBanner } from "@/components/market-regime-banner";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

// ─── Set-Alert dialog ─────────────────────────────────────────────────────────

function AlertButton({ symbol, currentPrice }: { symbol: string; currentPrice: number }) {
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState("");
  const [condition, setCondition] = useState<"ABOVE" | "BELOW">("ABOVE");

  const mutation = useMutation({
    mutationFn: async (payload: { symbol: string; targetPrice: number; condition: "ABOVE" | "BELOW" }) => {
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
        <Bell className="h-4 w-4" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-sm" onClick={e => e.stopPropagation()}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-amber-400" />
              Set Alert — {symbol}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="flex items-center justify-between text-sm text-muted-foreground">
              <span>Current price</span>
              <span className="font-mono font-medium text-foreground">₹{currentPrice.toFixed(2)}</span>
            </div>
            <div className="space-y-1.5">
              <Label>Condition</Label>
              <Select value={condition} onValueChange={v => setCondition(v as "ABOVE" | "BELOW")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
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
                onChange={e => setPrice(e.target.value)}
                step="0.05"
              />
            </div>
            {price && parseFloat(price) > 0 && (
              <div className={`text-xs px-3 py-2 rounded-md ${
                condition === "ABOVE"
                  ? "bg-emerald-950/40 text-emerald-400 border border-emerald-500/20"
                  : "bg-rose-950/40 text-rose-400 border border-rose-500/20"
              }`}>
                Alert when {symbol} goes {condition} ₹{parseFloat(price).toFixed(2)}
                {" "}({condition === "ABOVE" ? "+" : ""}{((parseFloat(price) - currentPrice) / currentPrice * 100).toFixed(1)}% from current)
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              onClick={() => {
                const p = parseFloat(price);
                if (!p || p <= 0) return toast.error("Enter a valid price");
                mutation.mutate({ symbol, targetPrice: p, condition });
              }}
              disabled={mutation.isPending || !price || parseFloat(price) <= 0}
              className="gap-2"
            >
              {mutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bell className="h-4 w-4" />}
              Set Alert
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ─── Alert type helpers ───────────────────────────────────────────────────────

function AlertTypePill({ type }: { type: string }) {
  if (type === "PULLBACK")   return <Badge className="text-[10px] px-1.5 bg-amber-500/20 text-amber-300 border-amber-500/40 border">📈 Pullback</Badge>;
  if (type === "VWAP_CROSS") return <Badge className="text-[10px] px-1.5 bg-blue-500/20 text-blue-300 border-blue-500/40 border">⚡ VWAP Cross</Badge>;
  if (type === "BREAKOUT")   return <Badge className="text-[10px] px-1.5 bg-emerald-500/20 text-emerald-300 border-emerald-500/40 border">🚀 Breakout</Badge>;
  return null;
}

function RegimePill({ regime }: { regime: string }) {
  const cls =
    regime === "BULL"     ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
    : regime === "BEAR"   ? "bg-rose-500/15 text-rose-400 border-rose-500/30"
    : regime === "CAUTION"? "bg-amber-500/15 text-amber-400 border-amber-500/30"
    :                       "bg-blue-500/15 text-blue-400 border-blue-500/30";
  return (
    <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${cls}`}>{regime}</span>
  );
}

function timeAgo(ts: string): string {
  const diff = Date.now() - new Date(ts).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  return `${Math.floor(m / 60)}h ${m % 60}m ago`;
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function Watchlist() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useGetWatchlist();
  const removeFromWatchlist = useRemoveFromWatchlist();
  const { permission, request: requestPermission } = useNotificationPermission();

  const [alertsEnabled, setAlertsEnabled] = useState(true);
  const [checking, setChecking]           = useState(false);

  const { alerts, unreadCount, clearUnread, clearAll } = useWatchlistAlerts({
    enabled: alertsEnabled,
  });

  // Fetch alert history from server on mount
  const { data: historyData, refetch: refetchHistory } = useQuery<{ alerts: any[] }>({
    queryKey: ["watchlist-alert-history"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/watchlist/alerts/history`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    staleTime: 5 * 60 * 1000,
  });

  const handleRemove = (id: number, symbol: string) => {
    removeFromWatchlist.mutate({ id }, {
      onSuccess: () => {
        toast.success(`${symbol} removed from watchlist`);
        queryClient.invalidateQueries({ queryKey: getGetWatchlistQueryKey() });
      },
      onError: () => toast.error("Failed to remove item"),
    });
  };

  const handleCheckNow = async () => {
    setChecking(true);
    try {
      const r = await fetch(`${BASE}/api/watchlist/alerts/check`);
      const d = await r.json();
      if (d.triggered === 0) {
        toast.info("No pullback setups on your watchlist right now.");
      } else {
        toast.success(`${d.triggered} alert${d.triggered > 1 ? "s" : ""} fired!`);
        refetchHistory();
      }
    } catch {
      toast.error("Check failed — is the server running?");
    } finally {
      setChecking(false);
    }
  };

  const combinedAlerts = [
    ...alerts,
    ...(historyData?.alerts ?? []).filter(
      h => !alerts.some(a => a.timestamp === h.timestamp && a.symbol === h.symbol)
    ),
  ].slice(0, 50);

  return (
    <div className="space-y-6">
      {/* ── Header ── */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Watchlist</h1>
          <p className="text-muted-foreground">Monitor your tracked stocks with live pullback alerts</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleCheckNow}
            disabled={checking}
          >
            {checking
              ? <><RefreshCw className="mr-2 h-4 w-4 animate-spin" />Checking…</>
              : <><Zap className="mr-2 h-4 w-4" />Check Now</>
            }
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => queryClient.invalidateQueries({ queryKey: getGetWatchlistQueryKey() })}
          >
            <RefreshCw className="mr-2 h-4 w-4" />Refresh
          </Button>
        </div>
      </div>

      {/* ── Regime banner ── */}
      <MarketRegimeBanner />

      {/* ── Alert permission + controls ── */}
      <Card className={`border ${
        permission === "granted"
          ? "border-emerald-500/30 bg-emerald-950/20"
          : permission === "denied"
          ? "border-rose-500/30 bg-rose-950/20"
          : "border-amber-500/30 bg-amber-950/20"
      }`}>
        <CardContent className="p-4">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            {/* Permission status */}
            <div className="flex items-center gap-3 flex-1">
              {permission === "granted" ? (
                <Bell className="h-5 w-5 text-emerald-400 shrink-0" />
              ) : permission === "denied" ? (
                <BellOff className="h-5 w-5 text-rose-400 shrink-0" />
              ) : (
                <BellRing className="h-5 w-5 text-amber-400 shrink-0" />
              )}
              <div>
                {permission === "granted" ? (
                  <>
                    <p className="text-sm font-semibold text-emerald-300">Push notifications active</p>
                    <p className="text-xs text-muted-foreground">You'll get a browser alert when a watchlist stock enters a pullback zone during market hours.</p>
                  </>
                ) : permission === "denied" ? (
                  <>
                    <p className="text-sm font-semibold text-rose-300">Notifications blocked</p>
                    <p className="text-xs text-muted-foreground">Click the lock icon in your browser's address bar and allow notifications to re-enable alerts.</p>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-semibold text-amber-300">Enable push notifications</p>
                    <p className="text-xs text-muted-foreground">Get an instant browser alert when a watchlist stock enters a VWAP pullback zone — even when this tab is in the background.</p>
                  </>
                )}
              </div>
            </div>

            {/* Controls */}
            <div className="flex items-center gap-2 shrink-0">
              {permission === "default" && (
                <Button size="sm" onClick={requestPermission} className="bg-amber-500 hover:bg-amber-600 text-black">
                  <Bell className="mr-2 h-3.5 w-3.5" />Enable Alerts
                </Button>
              )}
              {permission === "granted" && (
                <Button
                  size="sm"
                  variant={alertsEnabled ? "default" : "outline"}
                  className={alertsEnabled ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/30" : ""}
                  onClick={() => { setAlertsEnabled(p => !p); clearUnread(); }}
                >
                  {alertsEnabled
                    ? <><CheckCircle2 className="mr-2 h-3.5 w-3.5" />Alerts ON</>
                    : <><BellOff className="mr-2 h-3.5 w-3.5" />Alerts OFF</>
                  }
                </Button>
              )}
            </div>
          </div>

          {/* Alert conditions legend */}
          <div className="mt-3 pt-3 border-t border-white/10 flex flex-wrap gap-x-6 gap-y-1.5 text-[11px] text-muted-foreground">
            <div className="flex items-center gap-1.5"><span className="text-amber-400">📈</span> <span><span className="text-white/70 font-medium">Pullback</span> — 0–2.5% above VWAP, rising slope &amp; buying flow</span></div>
            <div className="flex items-center gap-1.5"><span className="text-blue-400">⚡</span> <span><span className="text-white/70 font-medium">VWAP Cross</span> — fresh cross above VWAP with rising slope</span></div>
            <div className="flex items-center gap-1.5"><span className="text-emerald-400">🚀</span> <span><span className="text-white/70 font-medium">Breakout</span> — Score ≥ 4, BULLISH signal</span></div>
            <div className="flex items-center gap-1.5"><ShieldCheck className="h-3 w-3 text-white/50" /> <span>Regime-aware: no BULLISH alerts in Bear regime · 30-min cooldown per symbol</span></div>
          </div>
        </CardContent>
      </Card>

      {/* ── Watchlist table ── */}
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6">Symbol</TableHead>
                <TableHead>Price</TableHead>
                <TableHead>Today's Change</TableHead>
                <TableHead>P&amp;L (Since Add)</TableHead>
                <TableHead>RSI</TableHead>
                <TableHead>Signal</TableHead>
                <TableHead className="text-right pr-6">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i}>
                    {Array.from({ length: 7 }).map((_, j) => (
                      <TableCell key={j} className={j === 0 ? "pl-6" : j === 6 ? "pr-6 text-right" : ""}>
                        <Skeleton className="h-5 w-full max-w-[80px]" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : data?.items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-32 text-center text-muted-foreground">
                    Your watchlist is empty. Add stocks from the Screener or Stocks page.
                  </TableCell>
                </TableRow>
              ) : data?.items.map((item) => {
                const plValue = item.currentPrice - item.addedPrice;
                const plPct   = (plValue / item.addedPrice) * 100;
                const hasRecentAlert = combinedAlerts.some(
                  a => a.symbol === item.symbol &&
                    Date.now() - new Date(a.timestamp).getTime() < 60 * 60 * 1000
                );
                return (
                  <TableRow key={item.id} className={hasRecentAlert ? "bg-amber-950/20" : ""}>
                    <TableCell className="pl-6">
                      <div className="flex items-center gap-1.5">
                        <Link href={`/stocks/${item.symbol}`} className="font-medium hover:underline hover:text-primary">
                          {item.symbol}
                        </Link>
                        {hasRecentAlert && (
                          <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-amber-500/20 text-amber-400 border border-amber-500/30 animate-pulse">ALERT</span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="font-mono">₹{item.currentPrice.toFixed(2)}</TableCell>
                    <TableCell><PriceChange change={item.change} changePct={item.changePct} /></TableCell>
                    <TableCell><PriceChange change={plValue} changePct={plPct} showIcon /></TableCell>
                    <TableCell><RsiBadge value={item.indicators?.rsi14} /></TableCell>
                    <TableCell>
                      {item.signalType ? (
                        <span className={item.signalType === "BULLISH" ? "text-green-500 text-xs font-bold" : "text-red-500 text-xs font-bold"}>
                          {item.signalType}
                        </span>
                      ) : "—"}
                    </TableCell>
                    <TableCell className="text-right pr-4">
                      <div className="flex items-center justify-end gap-0">
                        <AlertButton symbol={item.symbol} currentPrice={item.currentPrice} />
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleRemove(item.id, item.symbol)}
                          disabled={removeFromWatchlist.isPending}
                          className="h-7 w-7"
                        >
                          <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* ── Alert history ── */}
      <Card>
        <CardHeader className="pb-3 border-b">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <BellRing className="h-4 w-4 text-amber-400" />
                Alert History
                {unreadCount > 0 && (
                  <span className="ml-1 bg-amber-500 text-black text-[10px] font-bold px-1.5 py-0.5 rounded-full">{unreadCount} new</span>
                )}
              </CardTitle>
              <CardDescription className="text-xs mt-0.5">Pullback, VWAP cross, and breakout alerts for your watchlist stocks</CardDescription>
            </div>
            <div className="flex items-center gap-2">
              {unreadCount > 0 && (
                <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={clearUnread}>
                  Mark all read
                </Button>
              )}
              {combinedAlerts.length > 0 && (
                <Button size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground" onClick={clearAll}>
                  Clear
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {combinedAlerts.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center text-muted-foreground">
              <Bell className="h-8 w-8 mb-3 opacity-30" />
              <p className="text-sm font-medium">No alerts yet</p>
              <p className="text-xs mt-1">Alerts fire automatically every 5 min during market hours (9:15–15:30 IST)</p>
              <Button size="sm" variant="outline" className="mt-4" onClick={handleCheckNow} disabled={checking}>
                <Zap className="mr-2 h-3.5 w-3.5" />Run check now
              </Button>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {combinedAlerts.map((alert, i) => (
                <div key={`${alert.symbol}-${alert.timestamp}-${i}`} className="flex items-start gap-4 px-5 py-3 hover:bg-muted/30 transition-colors">
                  {/* Icon */}
                  <div className="shrink-0 mt-0.5">
                    {alert.alertType === "PULLBACK"   && <TrendingUp className="h-4 w-4 text-amber-400" />}
                    {alert.alertType === "VWAP_CROSS" && <Zap        className="h-4 w-4 text-blue-400"  />}
                    {alert.alertType === "BREAKOUT"   && <Rocket      className="h-4 w-4 text-emerald-400" />}
                  </div>
                  {/* Main info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Link href={`/stocks/${alert.symbol}`} className="font-semibold text-sm hover:underline hover:text-primary">
                        {alert.symbol}
                      </Link>
                      <AlertTypePill type={alert.alertType} />
                      {alert.regime && <RegimePill regime={alert.regime} />}
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">{alert.body}</p>
                  </div>
                  {/* Score + Time */}
                  <div className="shrink-0 text-right">
                    <div className="text-xs font-bold font-mono text-emerald-400">Score {alert.score}</div>
                    <div className="flex items-center gap-1 text-[10px] text-muted-foreground mt-0.5 justify-end">
                      <Clock className="h-3 w-3" />
                      {timeAgo(alert.timestamp)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
