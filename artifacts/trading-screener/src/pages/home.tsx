import React from "react";
import { useGetMarketOverview, useGetSignalStats } from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowDown, ArrowUp, Activity, Clock } from "lucide-react";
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
