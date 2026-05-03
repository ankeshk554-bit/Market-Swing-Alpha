import React, { useState } from "react";
import { useListSignals, useAddToWatchlist } from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Link } from "wouter";
import { RsiBadge } from "@/components/rsi-badge";
import { SignalStrengthBadge } from "@/components/signal-strength-badge";
import { Target, ShieldAlert, ArrowRight, Bookmark, BookmarkCheck, Loader2 } from "lucide-react";
import type { ListSignalsType } from "@workspace/api-client-react/src/generated/api.schemas";
import { MarketRegimeBanner, useRegime } from "@/components/market-regime-banner";
import { BreakoutScanner } from "@/components/breakout-scanner";
import { RsiDivergenceScanner } from "@/components/rsi-divergence-scanner";
import { VolumeClimaxScanner } from "@/components/volume-climax-scanner";
import { toast } from "sonner";

function SignalWatchButton({ symbol }: { symbol: string }) {
  const [added, setAdded] = useState(false);
  const mut = useAddToWatchlist();
  return (
    <Button
      size="sm"
      variant={added ? "secondary" : "outline"}
      className={`h-7 px-2.5 gap-1.5 text-xs ${added ? "text-emerald-400 border-emerald-500/40" : ""}`}
      disabled={mut.isPending}
      onClick={() => {
        if (added) return;
        mut.mutate({ data: { symbol } }, {
          onSuccess: () => { setAdded(true); toast.success(`${symbol} added to watchlist`); },
          onError: () => toast.error(`Failed to add ${symbol}`),
        });
      }}
    >
      {mut.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : added ? <BookmarkCheck className="h-3 w-3" /> : <Bookmark className="h-3 w-3" />}
      {added ? "Watching" : "Watch"}
    </Button>
  );
}

export default function Signals() {
  const [type, setType] = useState<ListSignalsType>("ALL");
  const [minWinRate, setMinWinRate] = useState([60]);
  const [regimeFilter, setRegimeFilter] = useState(false);

  const { data: regime } = useRegime();

  const { data, isLoading } = useListSignals({
    type: type === "ALL" ? undefined : type,
    minWinRate: minWinRate[0]
  });

  const filteredSignals = React.useMemo(() => {
    const signals = data?.signals ?? [];
    if (!regimeFilter || !regime?.ok) return signals;

    const r = regime.regime;
    return signals.filter(signal => {
      if (r === "BULL")     return signal.signalType === "BULLISH";
      if (r === "BEAR")     return signal.signalType === "BEARISH";
      if (r === "CAUTION")  return signal.signalType === "BULLISH" && signal.strength === "HIGH";
      if (r === "RECOVERY") return signal.signalType === "BULLISH" && signal.strength === "HIGH";
      return true;
    });
  }, [data, regime, regimeFilter]);

  const hiddenCount = (data?.signals?.length ?? 0) - filteredSignals.length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Trading Signals</h1>
          <p className="text-muted-foreground">High-probability swing setups detected in the market</p>
        </div>
        
        <div className="flex items-center gap-4">
          <div className="flex flex-col gap-1 w-48">
            <span className="text-xs text-muted-foreground">Min Win Rate: {minWinRate[0]}%</span>
            <Slider
              value={minWinRate}
              onValueChange={setMinWinRate}
              max={95}
              min={40}
              step={5}
            />
          </div>
          
          <Select value={type} onValueChange={(val: any) => setType(val)}>
            <SelectTrigger className="w-[180px]">
              <SelectValue placeholder="Signal Type" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Signals</SelectItem>
              <SelectItem value="BULLISH">Bullish Only</SelectItem>
              <SelectItem value="BEARISH">Bearish Only</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Breakout Scanner */}
      <BreakoutScanner />

      {/* RSI Divergence Scanner */}
      <RsiDivergenceScanner />

      {/* Volume Climax Scanner */}
      <VolumeClimaxScanner />

      {/* Market Regime Banner */}
      <MarketRegimeBanner
        showFilter
        filterEnabled={regimeFilter}
        onFilterChange={setRegimeFilter}
      />

      {/* Hidden count notice */}
      {regimeFilter && hiddenCount > 0 && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-md bg-muted/40 border border-border text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">{hiddenCount}</span> signal{hiddenCount !== 1 ? "s" : ""} hidden by the regime filter
          ({regime?.regime === "BULL" ? "showing bullish only" : regime?.regime === "BEAR" ? "showing bearish only" : "showing high-strength bullish only"}).
          <button className="ml-auto underline hover:text-foreground" onClick={() => setRegimeFilter(false)}>Clear</button>
        </div>
      )}

      {isLoading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Card key={i}>
              <CardHeader>
                <Skeleton className="h-6 w-1/3 mb-2" />
                <Skeleton className="h-4 w-1/2" />
              </CardHeader>
              <CardContent>
                <Skeleton className="h-20 w-full" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : filteredSignals.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-center border rounded-lg border-dashed bg-card/50">
          <p className="text-xl font-medium text-muted-foreground">No signals found matching criteria</p>
          <p className="text-sm text-muted-foreground mt-2">
            {regimeFilter
              ? "Regime filter is active — try disabling it or adjusting signal type."
              : "Try adjusting the min win rate slider or signal type."}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredSignals.map((signal) => (
            <Card key={signal.id} className="flex flex-col">
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between">
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      <Link href={`/stocks/${signal.symbol}`} className="hover:underline hover:text-primary">
                        {signal.symbol}
                      </Link>
                      <Badge variant={signal.signalType === "BULLISH" ? "default" : "destructive"}>
                        {signal.signalType}
                      </Badge>
                      {regime?.ok && (
                        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${
                          regime.regime === "BULL"     ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                          : regime.regime === "BEAR"   ? "bg-rose-500/15 text-rose-400 border-rose-500/30"
                          : regime.regime === "CAUTION"? "bg-amber-500/15 text-amber-400 border-amber-500/30"
                          :                              "bg-blue-500/15 text-blue-400 border-blue-500/30"
                        }`}>
                          {regime.regime}
                        </span>
                      )}
                    </CardTitle>
                    <CardDescription className="mt-1">{signal.setupName}</CardDescription>
                  </div>
                  <SignalStrengthBadge strength={signal.strength} />
                </div>
              </CardHeader>
              <CardContent className="flex-1 space-y-4">
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <div className="space-y-1">
                    <span className="text-muted-foreground block text-xs">Current</span>
                    <span className="font-mono font-medium">₹{signal.currentPrice.toFixed(2)}</span>
                  </div>
                  <div className="space-y-1">
                    <span className="text-muted-foreground block text-xs flex items-center gap-1"><Target className="h-3 w-3" /> Target</span>
                    <span className="font-mono text-green-500">₹{signal.targetPrice.toFixed(2)}</span>
                  </div>
                  <div className="space-y-1">
                    <span className="text-muted-foreground block text-xs flex items-center gap-1"><ShieldAlert className="h-3 w-3" /> Stop Loss</span>
                    <span className="font-mono text-red-500">₹{signal.stopLoss.toFixed(2)}</span>
                  </div>
                  <div className="space-y-1">
                    <span className="text-muted-foreground block text-xs">Win Rate</span>
                    <Badge variant="outline" className="bg-primary/10 text-primary border-primary/20 font-mono">
                      {signal.winRate.toFixed(1)}%
                    </Badge>
                  </div>
                </div>
                
                <div className="p-3 bg-muted/50 rounded-md text-xs text-muted-foreground line-clamp-2">
                  {signal.setupDescription}
                </div>
              </CardContent>
              <CardFooter className="pt-0 border-t mt-auto p-4 flex justify-between items-center gap-2">
                <div className="flex items-center gap-2">
                  <div className="text-xs text-muted-foreground font-mono">
                    R:R 1:{signal.riskRewardRatio.toFixed(1)}
                  </div>
                  <SignalWatchButton symbol={signal.symbol} />
                </div>
                <Button variant="ghost" size="sm" asChild>
                  <Link href={`/stocks/${signal.symbol}`}>
                    View Chart <ArrowRight className="ml-2 h-4 w-4" />
                  </Link>
                </Button>
              </CardFooter>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
