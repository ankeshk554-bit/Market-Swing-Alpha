import React from "react";
import { useGetMarketOverview, useGetSignalStats } from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowDown, ArrowUp, Activity, Clock, TrendingUp, TrendingDown, BarChart2 } from "lucide-react";
import { DailyPnlWidget } from "@/components/daily-pnl-widget";
import { Link } from "wouter";
import { MarketRegimeBanner } from "@/components/market-regime-banner";
import { PnlAttributionChart } from "@/components/pnl-attribution-chart";
import { SectorRotationHeatmap } from "@/components/sector-rotation-heatmap";
import { NiftyVolumeProfile } from "@/components/nifty-volume-profile";

function formatPrice(price: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(price);
}

function StockRow({ symbol, name, currentPrice, changePct, isGainer }: {
  symbol: string; name: string; currentPrice: number; changePct: number; isGainer: boolean;
}) {
  return (
    <Link href={`/stocks/${symbol}`} className="flex items-center justify-between group rounded-md hover:bg-muted/50 px-2 py-1.5 -mx-2 transition-colors">
      <div className="min-w-0">
        <p className="text-sm font-medium leading-none group-hover:text-primary transition-colors">{symbol}</p>
        <p className="text-xs text-muted-foreground mt-0.5 truncate max-w-[180px]">{name}</p>
      </div>
      <div className="text-right shrink-0 ml-4">
        <div className="font-mono text-sm">{formatPrice(currentPrice).replace("₹", "₹")}</div>
        <div className={`font-mono text-xs font-medium ${isGainer ? "text-green-500" : "text-red-500"}`}>
          {isGainer ? "+" : ""}{changePct.toFixed(2)}%
        </div>
      </div>
    </Link>
  );
}

function BreadthGauge({ advancers, decliners, unchanged }: { advancers: number; decliners: number; unchanged: number }) {
  const total = Math.max(advancers + decliners + unchanged, 1);
  const advPct = Math.round((advancers / total) * 100);
  const decPct = Math.round((decliners / total) * 100);
  const flatPct = Math.max(0, 100 - advPct - decPct);
  const ratio = decliners > 0 ? (advancers / decliners).toFixed(2) : advancers > 0 ? "99+" : "1.00";

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-medium">Market Breadth</CardTitle>
        <CardDescription>Advancers vs decliners across tracked stocks</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="h-3 w-full overflow-hidden rounded-full bg-muted flex">
          <div className="bg-emerald-500" style={{ width: `${advPct}%` }} />
          <div className="bg-slate-500/60" style={{ width: `${flatPct}%` }} />
          <div className="bg-rose-500" style={{ width: `${decPct}%` }} />
        </div>
        <div className="grid grid-cols-3 gap-3 text-sm">
          <div>
            <div className="text-emerald-400 font-semibold">{advancers}</div>
            <div className="text-muted-foreground text-xs">Advancers</div>
          </div>
          <div>
            <div className="text-slate-400 font-semibold">{unchanged}</div>
            <div className="text-muted-foreground text-xs">Unchanged</div>
          </div>
          <div>
            <div className="text-rose-400 font-semibold">{decliners}</div>
            <div className="text-muted-foreground text-xs">Decliners</div>
          </div>
        </div>
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>Advance/Decline Ratio</span>
          <span className="font-mono text-foreground">{ratio}</span>
        </div>
      </CardContent>
    </Card>
  );
}

export default function Home() {
  const { data: marketOverview, isLoading: isLoadingMarket } = useGetMarketOverview({
    query: { refetchInterval: 30_000, staleTime: 15_000 },
  });
  const { data: signalStats, isLoading: isLoadingStats } = useGetSignalStats({
    query: { refetchInterval: 60_000, staleTime: 30_000 },
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight">Market Pulse</h1>
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Clock className="h-4 w-4" />
          <span>Live Market</span>
        </div>
      </div>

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
                <div className="flex items-center gap-2">
                  <CardTitle className="text-sm font-medium">{index.name}</CardTitle>
                  {index.source && (
                    <span className={`text-[8px] px-1 py-0.5 rounded border ${
                      index.source === "FYERS"
                        ? "text-emerald-400 border-emerald-500/30 bg-emerald-500/10"
                        : "text-amber-400 border-amber-500/30 bg-amber-500/10"
                    }`}>
                      {index.source}
                    </span>
                  )}
                </div>
                <Activity className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold font-mono">{formatPrice(index.value).replace("₹", "")}</div>
                <div className={`flex items-center text-sm font-mono ${index.change >= 0 ? "text-green-500" : "text-red-500"}`}>
                  {index.change >= 0 ? <ArrowUp className="mr-1 h-4 w-4" /> : <ArrowDown className="mr-1 h-4 w-4" />}
                  {Math.abs(index.change).toFixed(2)} ({Math.abs(index.changePct).toFixed(2)}%)
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-7">
        <div className="lg:col-span-4 space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle>Top Movers</CardTitle>
              <CardDescription>Price changes and volume leaders today</CardDescription>
            </CardHeader>
            <CardContent>
              {isLoadingMarket ? (
                <Skeleton className="h-[220px] w-full" />
              ) : (
                <Tabs defaultValue="gainers">
                  <TabsList className="mb-4 w-full grid grid-cols-3">
                    <TabsTrigger value="gainers" className="gap-1.5">
                      <TrendingUp className="h-3.5 w-3.5 text-green-500" />
                      <span>Gainers</span>
                    </TabsTrigger>
                    <TabsTrigger value="losers" className="gap-1.5">
                      <TrendingDown className="h-3.5 w-3.5 text-red-500" />
                      <span>Losers</span>
                    </TabsTrigger>
                    <TabsTrigger value="volume" className="gap-1.5">
                      <BarChart2 className="h-3.5 w-3.5 text-blue-400" />
                      <span>Volume</span>
                    </TabsTrigger>
                  </TabsList>

                  <TabsContent value="gainers" className="space-y-1 mt-0">
                    {marketOverview?.topGainers.slice(0, 5).map((stock) => (
                      <StockRow key={stock.symbol} {...stock} isGainer={true} />
                    ))}
                  </TabsContent>

                  <TabsContent value="losers" className="space-y-1 mt-0">
                    {marketOverview?.topLosers.slice(0, 5).map((stock) => (
                      <StockRow key={stock.symbol} {...stock} isGainer={false} />
                    ))}
                  </TabsContent>

                  <TabsContent value="volume" className="space-y-1 mt-0">
                    {marketOverview?.highVolumeStocks.slice(0, 5).map((stock) => (
                      <StockRow key={stock.symbol} {...stock} isGainer={stock.changePct >= 0} />
                    ))}
                  </TabsContent>
                </Tabs>
              )}
            </CardContent>
          </Card>

          {!isLoadingMarket && marketOverview?.marketBreadth && (
            <BreadthGauge
              advancers={marketOverview.marketBreadth.advancers}
              decliners={marketOverview.marketBreadth.decliners}
              unchanged={marketOverview.marketBreadth.unchanged}
            />
          )}
        </div>

        <div className="lg:col-span-3 flex flex-col gap-4">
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

      <div className="grid gap-4 md:grid-cols-2">
        <NiftyVolumeProfile />
        <PnlAttributionChart />
      </div>

      <SectorRotationHeatmap />
    </div>
  );
}
