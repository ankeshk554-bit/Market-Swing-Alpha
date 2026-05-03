import React, { useState } from "react";
import { useGetMarketOverview, useGetSignalStats } from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowDown, ArrowUp, Activity, Clock, TrendingUp, TrendingDown, Flame, BarChart2 } from "lucide-react";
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

export default function Home() {
  const { data: marketOverview, isLoading: isLoadingMarket } = useGetMarketOverview();
  const { data: signalStats, isLoading: isLoadingStats } = useGetSignalStats();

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

      {/* Index cards */}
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

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-7">
        {/* Top Movers — tabbed gainers / losers / volume */}
        <Card className="col-span-4">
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

      {/* NIFTY Market Profile */}
      <div className="grid gap-4 md:grid-cols-2">
        <NiftyVolumeProfile />
        <PnlAttributionChart />
      </div>

      {/* Sector Rotation */}
      <SectorRotationHeatmap />
    </div>
  );
}
