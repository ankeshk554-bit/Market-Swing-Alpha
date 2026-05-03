import React from "react";
import { useQuery } from "@tanstack/react-query";
import { useGetMarketOverview, useGetSignalStats, useGetSectorPerformance } from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { ArrowDown, ArrowUp, Activity, BarChart3, Clock, TrendingUp, TrendingDown, Minus, AlertTriangle, CheckCircle2, Zap } from "lucide-react";
import { DailyPnlWidget } from "@/components/daily-pnl-widget";
import { Link } from "wouter";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

function formatPrice(price: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(price);
}

// ─── Market Regime Banner ─────────────────────────────────────────────────────

interface RegimeData {
  ok: boolean;
  price: number;
  ema20: number;
  aboveEma20: boolean;
  distancePct: number;
  changePct: number;
  emaSlope: number;
  signal: "BULL" | "BEAR";
  advice: string;
  asOf: string;
  error?: string;
}

function MarketRegimeBanner() {
  const { data, isLoading } = useQuery<RegimeData>({
    queryKey: ["market-regime"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/market/regime`);
      if (!r.ok) throw new Error("Failed");
      return r.json();
    },
    staleTime: 5 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
  });

  if (isLoading) {
    return <Skeleton className="h-16 w-full rounded-lg" />;
  }

  if (!data?.ok) {
    return null;
  }

  const isBull = data.aboveEma20;
  const slopeRising = data.emaSlope > 0;

  return (
    <div className={`flex items-center gap-4 rounded-lg border px-4 py-3 ${
      isBull
        ? "border-emerald-500/30 bg-emerald-950/20"
        : "border-rose-500/30 bg-rose-950/20"
    }`}>
      {/* Signal icon */}
      <div className={`shrink-0 h-10 w-10 rounded-full flex items-center justify-center ${
        isBull ? "bg-emerald-500/20" : "bg-rose-500/20"
      }`}>
        {isBull
          ? <CheckCircle2 className="h-5 w-5 text-emerald-400" />
          : <AlertTriangle className="h-5 w-5 text-rose-400" />}
      </div>

      {/* Main content */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`text-sm font-bold ${isBull ? "text-emerald-300" : "text-rose-300"}`}>
            {isBull ? "✅ Market Regime: BULLISH" : "⛔ Market Regime: BEARISH"}
          </span>
          <Badge variant="outline" className={`text-[10px] ${isBull ? "border-emerald-500/40 text-emerald-400" : "border-rose-500/40 text-rose-400"}`}>
            Nifty 50 {isBull ? "above" : "below"} 20EMA
          </Badge>
          <Badge variant="outline" className="text-[10px] border-border text-muted-foreground">
            {slopeRising ? "↗ EMA rising" : "↘ EMA falling"}
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground mt-0.5 truncate">{data.advice}</p>
      </div>

      {/* Stats */}
      <div className="hidden md:flex items-center gap-6 shrink-0">
        <div className="text-center">
          <p className="text-[9px] text-muted-foreground uppercase tracking-wide">Nifty 50</p>
          <p className="text-sm font-bold font-mono text-foreground">{data.price.toLocaleString("en-IN")}</p>
          <p className={`text-[10px] font-mono ${data.changePct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
            {data.changePct >= 0 ? "+" : ""}{data.changePct}%
          </p>
        </div>
        <div className="text-center">
          <p className="text-[9px] text-muted-foreground uppercase tracking-wide">20 EMA</p>
          <p className="text-sm font-bold font-mono text-foreground">{data.ema20.toLocaleString("en-IN")}</p>
          <p className={`text-[10px] font-mono ${isBull ? "text-emerald-400" : "text-rose-400"}`}>
            {isBull ? "+" : ""}{data.distancePct}% {isBull ? "above" : "below"}
          </p>
        </div>
        <div className="text-center hidden lg:block">
          <p className="text-[9px] text-muted-foreground uppercase tracking-wide">Safe to Long?</p>
          <p className={`text-base font-bold ${isBull ? "text-emerald-400" : "text-rose-400"}`}>
            {isBull ? "YES" : "NO"}
          </p>
          <p className="text-[9px] text-muted-foreground">per regime filter</p>
        </div>
      </div>
    </div>
  );
}

export default function Home() {
  const { data: marketOverview, isLoading: isLoadingMarket } = useGetMarketOverview();
  const { data: signalStats, isLoading: isLoadingStats } = useGetSignalStats();
  const { data: sectorPerformance, isLoading: isLoadingSectors } = useGetSectorPerformance();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight">Market Pulse</h1>
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Clock className="h-4 w-4" />
          <span>Live Market</span>
        </div>
      </div>

      {/* Market Regime Banner */}
      <MarketRegimeBanner />

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {isLoadingMarket ? (
          Array.from({ length: 4 }).map((_, i) => (
            <Card key={i}>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <Skeleton className="h-4 w-20" />
                <Skeleton className="h-4 w-4 rounded-full" />
              </CardHeader>
              <CardContent>
                <Skeleton className="h-8 w-24 mb-2" />
                <Skeleton className="h-4 w-16" />
              </CardContent>
            </Card>
          ))
        ) : (
          marketOverview?.indices.map((index) => (
            <Card key={index.name}>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">{index.name}</CardTitle>
                <Activity className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold font-mono">{formatPrice(index.value).replace('₹', '')}</div>
                <div className={`flex items-center text-sm font-mono ${index.change >= 0 ? "text-green-500" : "text-red-500"}`}>
                  {index.change >= 0 ? <ArrowUp className="mr-1 h-4 w-4" /> : <ArrowDown className="mr-1 h-4 w-4" />}
                  {Math.abs(index.change).toFixed(2)} ({Math.abs(index.changePct).toFixed(2)}%)
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-7">
        <Card className="col-span-4">
          <CardHeader>
            <CardTitle>Top Movers</CardTitle>
            <CardDescription>Highest volume and price changes today</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-8">
              {isLoadingMarket ? (
                <Skeleton className="h-[200px] w-full" />
              ) : (
                <div className="space-y-4">
                  {marketOverview?.topGainers.slice(0, 5).map((stock) => (
                    <div key={stock.symbol} className="flex items-center justify-between">
                      <div className="space-y-1">
                        <p className="text-sm font-medium leading-none">{stock.symbol}</p>
                        <p className="text-sm text-muted-foreground">{stock.name}</p>
                      </div>
                      <div className="text-right">
                        <div className="font-mono text-sm">{formatPrice(stock.currentPrice)}</div>
                        <div className="font-mono text-sm text-green-500">+{stock.changePct.toFixed(2)}%</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        <div className="col-span-3 flex flex-col gap-4">
          {/* Daily P&L summary widget */}
          <DailyPnlWidget />

          <Card>
            <CardHeader>
              <CardTitle>Signal Stats</CardTitle>
              <CardDescription>Opportunities identified today</CardDescription>
            </CardHeader>
            <CardContent>
              {isLoadingStats ? (
                <Skeleton className="h-[160px] w-full" />
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <p className="text-sm font-medium text-muted-foreground">Bullish</p>
                      <p className="text-3xl font-bold text-green-500">{signalStats?.bullishCount}</p>
                    </div>
                    <div className="space-y-2">
                      <p className="text-sm font-medium text-muted-foreground">Bearish</p>
                      <p className="text-3xl font-bold text-red-500">{signalStats?.bearishCount}</p>
                    </div>
                  </div>
                  <div className="pt-4 border-t">
                    <p className="text-sm font-medium mb-3">Setup Breakdown</p>
                    <div className="space-y-2">
                      {signalStats?.setupBreakdown.map(setup => (
                        <div key={setup.setupName} className="flex items-center justify-between">
                          <span className="text-sm">{setup.setupName}</span>
                          <div className="flex items-center gap-4">
                            <span className="text-sm text-muted-foreground">{setup.count}</span>
                            <span className="text-sm font-mono text-primary">{setup.winRate.toFixed(0)}% WR</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
