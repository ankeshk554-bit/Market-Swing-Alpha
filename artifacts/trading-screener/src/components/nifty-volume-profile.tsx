import React, { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { RefreshCw, BarChart2, TrendingUp, TrendingDown, Minus, AlertCircle } from "lucide-react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

interface ProfileBin {
  priceMin:  number;
  priceMax:  number;
  priceMid:  number;
  tpo:       number;
  isPOC:     boolean;
  isVAH:     boolean;
  isVAL:     boolean;
  isInVA:    boolean;
}

interface VolumeProfileData {
  symbol:       string;
  name:         string;
  currentPrice: number;
  sessionDate:  string;
  binSize:      number;
  poc:          number;
  vah:          number;
  val:          number;
  totalBars:    number;
  priceHigh:    number;
  priceLow:     number;
  bins:         ProfileBin[];
  isMostRecent: boolean;
  cached:       boolean;
  computedAt:   string;
}

function fmtPrice(n: number) {
  return n.toLocaleString("en-IN", { maximumFractionDigits: 0 });
}

function LevelPill({ label, price, color }: { label: string; price: number; color: string }) {
  return (
    <div className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 border ${color}`}>
      <span className="text-[10px] font-bold uppercase tracking-wide opacity-70">{label}</span>
      <span className="font-mono text-xs font-bold">{fmtPrice(price)}</span>
    </div>
  );
}

export function NiftyVolumeProfile() {
  const [refreshKey, setRefreshKey] = React.useState(0);

  const { data, isLoading, isFetching, error } = useQuery<VolumeProfileData>({
    queryKey: ["nifty-volume-profile", refreshKey],
    queryFn: async () => {
      const r = await fetch(
        `${BASE}/api/market/volume-profile${refreshKey > 0 ? "?refresh=true" : ""}`
      );
      if (!r.ok) throw new Error("Failed to load");
      return r.json();
    },
    staleTime: 60_000,
    retry: 1,
    refetchInterval: 30_000,
  });

  // Only show bins that have at least 1 TPO hit
  const visibleBins = useMemo(() => {
    if (!data) return [];
    // Show all bins from day low to day high (reverse so highest price is on top)
    return [...data.bins].reverse().filter(b => b.tpo > 0 || b.isPOC || b.isVAH || b.isVAL);
  }, [data]);

  const maxTPO = useMemo(
    () => Math.max(...(visibleBins.map(b => b.tpo)), 1),
    [visibleBins]
  );

  const currentPriceBin = data
    ? data.bins.findIndex(b => data.currentPrice >= b.priceMin && data.currentPrice < b.priceMax)
    : -1;

  const currentAbovePOC = data ? data.currentPrice > data.poc : null;
  const currentInVA     = data ? data.currentPrice >= data.val && data.currentPrice <= data.vah : null;

  const sessionLabel = data
    ? data.isMostRecent
      ? "Today's session"
      : `Session: ${new Date(data.sessionDate + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}`
    : "";

  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <BarChart2 className="h-4 w-4 text-primary" />
              NIFTY 50 · Market Profile
            </CardTitle>
            <CardDescription className="text-xs mt-0.5">
              Price-Time Opportunity profile · 5-min bars · {sessionLabel}
            </CardDescription>
          </div>
          <Button
            variant="ghost" size="sm"
            className="h-7 w-7 p-0 shrink-0"
            onClick={() => setRefreshKey(k => k + 1)}
            disabled={isFetching}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
          </Button>
        </div>

        {/* POC / VAH / VAL pills */}
        {data && (
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <LevelPill
              label="POC"
              price={data.poc}
              color="border-amber-500/40 bg-amber-500/10 text-amber-400"
            />
            <LevelPill
              label="VAH"
              price={data.vah}
              color="border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
            />
            <LevelPill
              label="VAL"
              price={data.val}
              color="border-rose-500/40 bg-rose-500/10 text-rose-400"
            />
            <LevelPill
              label="LTP"
              price={data.currentPrice}
              color="border-blue-500/40 bg-blue-500/10 text-blue-400"
            />
            <div className="ml-auto flex items-center gap-1.5">
              {currentAbovePOC !== null && (
                <Badge variant="outline" className={`text-[10px] gap-1 ${
                  currentAbovePOC ? "text-emerald-400 border-emerald-500/30" : "text-rose-400 border-rose-500/30"
                }`}>
                  {currentAbovePOC
                    ? <><TrendingUp className="h-3 w-3" /> Above POC</>
                    : <><TrendingDown className="h-3 w-3" /> Below POC</>}
                </Badge>
              )}
              {currentInVA !== null && (
                <Badge variant="outline" className={`text-[10px] ${
                  currentInVA ? "text-muted-foreground" : "text-amber-400 border-amber-500/30"
                }`}>
                  {currentInVA ? "Inside VA" : "Outside VA"}
                </Badge>
              )}
            </div>
          </div>
        )}
      </CardHeader>

      <CardContent className="pb-4">
        {isLoading ? (
          <div className="space-y-1.5">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="flex items-center gap-2">
                <Skeleton className="h-3 w-14 shrink-0" />
                <Skeleton className="h-5" style={{ width: `${30 + Math.random() * 50}%` }} />
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center py-8 text-center">
            <AlertCircle className="h-8 w-8 text-muted-foreground/40 mb-2" />
            <p className="text-sm text-muted-foreground">Could not load market profile</p>
          </div>
        ) : (
          <div className="space-y-[2px] font-mono text-[10px]">
            {/* Legend row */}
            <div className="flex items-center gap-2 mb-3 text-[10px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block w-3 h-2 rounded-sm bg-amber-500/60" /> POC
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block w-3 h-2 rounded-sm bg-primary/40" /> Value Area
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block w-3 h-2 rounded-sm bg-muted-foreground/25" /> Outside VA
              </span>
              <span className="inline-flex items-center gap-1 ml-auto">
                <span className="inline-block w-2 h-2 rounded-full bg-blue-400" /> LTP
              </span>
            </div>

            {visibleBins.map((bin, idx) => {
              const barWidthPct = (bin.tpo / maxTPO) * 100;
              const isCurrentPrice = data
                ? data.currentPrice >= bin.priceMin && data.currentPrice < bin.priceMax
                : false;

              const barColor = bin.isPOC
                ? "bg-amber-500/70"
                : bin.isInVA
                ? "bg-primary/35"
                : "bg-muted-foreground/20";

              const labelColor = bin.isPOC
                ? "text-amber-400 font-bold"
                : bin.isVAH
                ? "text-emerald-400"
                : bin.isVAL
                ? "text-rose-400"
                : isCurrentPrice
                ? "text-blue-400"
                : "text-muted-foreground";

              return (
                <div key={bin.priceMid} className="flex items-center gap-2 group">
                  {/* Price label */}
                  <div className={`w-14 text-right shrink-0 leading-[18px] ${labelColor}`}>
                    {fmtPrice(bin.priceMid)}
                  </div>

                  {/* Bar */}
                  <div className="relative flex-1 h-[18px] flex items-center">
                    <div
                      className={`h-full rounded-sm transition-all ${barColor}`}
                      style={{ width: `${Math.max(barWidthPct, barWidthPct > 0 ? 1.5 : 0)}%` }}
                    />
                    {/* Badges */}
                    <div className="absolute left-0 top-0 h-full flex items-center gap-1 pl-1 pointer-events-none">
                      {bin.isPOC && (
                        <span className="text-[8px] font-black text-amber-300 leading-none">POC</span>
                      )}
                      {bin.isVAH && (
                        <span className="text-[8px] font-black text-emerald-400 leading-none">VAH</span>
                      )}
                      {bin.isVAL && (
                        <span className="text-[8px] font-black text-rose-400 leading-none">VAL</span>
                      )}
                    </div>
                    {/* LTP dot */}
                    {isCurrentPrice && (
                      <div className="absolute right-1 h-2 w-2 rounded-full bg-blue-400 shadow shadow-blue-400/50 animate-pulse" />
                    )}
                  </div>

                  {/* TPO count */}
                  <div className="w-5 text-right text-muted-foreground/50 shrink-0 leading-[18px]">
                    {bin.tpo}
                  </div>
                </div>
              );
            })}

            {/* X-axis labels */}
            <div className="flex items-center gap-2 mt-2 pt-2 border-t border-border/40">
              <div className="w-14 text-right text-muted-foreground/50">Price</div>
              <div className="flex-1 flex justify-between text-muted-foreground/50">
                <span>←  fewer bars</span>
                <span className="font-bold text-muted-foreground/70">{data?.totalBars} 5-min bars</span>
                <span>more bars →</span>
              </div>
              <div className="w-5 text-right text-muted-foreground/50">n</div>
            </div>

            {/* Insight line */}
            {data && (
              <div className="mt-3 pt-2 border-t border-border/40 text-muted-foreground/70 text-[11px] leading-relaxed">
                {currentAbovePOC && currentInVA && (
                  <span>Price above POC but inside Value Area — <span className="text-emerald-400">mildly bullish</span>, watch for acceptance above VAH {fmtPrice(data.vah)}.</span>
                )}
                {!currentAbovePOC && currentInVA && (
                  <span>Price below POC but inside Value Area — <span className="text-amber-400">neutral to bearish</span>, VAL {fmtPrice(data.val)} is key support.</span>
                )}
                {currentAbovePOC && !currentInVA && data.currentPrice > data.vah && (
                  <span>Price above VAH {fmtPrice(data.vah)} — <span className="text-emerald-400 font-semibold">bullish breakout</span> from value, trend following favoured.</span>
                )}
                {!currentAbovePOC && !currentInVA && data.currentPrice < data.val && (
                  <span>Price below VAL {fmtPrice(data.val)} — <span className="text-rose-400 font-semibold">bearish breakdown</span> from value, selling pressure intact.</span>
                )}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
