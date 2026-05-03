import React, { useState, useMemo } from "react";
import { useListStocks, useAddToWatchlist } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Link } from "wouter";
import { PriceChange } from "@/components/price-change";
import { RsiBadge } from "@/components/rsi-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Search, ChevronLeft, ChevronRight, X, Bookmark, BookmarkCheck } from "lucide-react";
import { toast } from "sonner";

function WatchButton({ symbol }: { symbol: string }) {
  const [watched, setWatched] = useState(false);
  const addMutation = useAddToWatchlist({
    onSuccess: () => { setWatched(true); toast.success(`${symbol} added to watchlist`); },
    onError: () => toast.error("Failed to add to watchlist"),
  });
  return (
    <Button
      variant="ghost"
      size="icon"
      className={`h-7 w-7 ${watched ? "text-primary" : "text-muted-foreground hover:text-primary"}`}
      onClick={e => { e.preventDefault(); e.stopPropagation(); addMutation.mutate({ data: { symbol, exchange: "NSE" } }); }}
      disabled={addMutation.isPending || watched}
      title={watched ? "In watchlist" : "Add to watchlist"}
    >
      {watched ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />}
    </Button>
  );
}

export default function Stocks() {
  const [exchange, setExchange] = useState<any>("ALL");
  const [sector, setSector] = useState<string>("");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const limit = 20;

  const isSearching = search.trim().length > 0;

  const { data, isLoading } = useListStocks({
    exchange: exchange === "ALL" ? undefined : exchange,
    sector: sector || undefined,
    limit: isSearching ? 200 : limit,
    offset: isSearching ? 0 : (page - 1) * limit,
  });

  const filteredStocks = useMemo(() => {
    if (!data?.stocks) return [];
    if (!isSearching) return data.stocks;
    const q = search.trim().toLowerCase();
    return data.stocks.filter(
      s => s.symbol.toLowerCase().includes(q) || s.name.toLowerCase().includes(q)
    );
  }, [data, search, isSearching]);

  const displayStocks = isSearching ? filteredStocks : data?.stocks ?? [];
  const total = isSearching ? filteredStocks.length : (data?.total ?? 0);

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearch(e.target.value);
    setPage(1);
  };

  const handleExchangeChange = (val: string) => {
    setExchange(val);
    setPage(1);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Stock Universe</h1>
          <p className="text-muted-foreground">Browse all tracked instruments across NSE/BSE</p>
        </div>
      </div>

      <Card>
        <CardHeader className="py-4">
          <div className="flex flex-col md:flex-row gap-4 items-center justify-between">
            <div className="flex items-center w-full md:w-auto gap-4">
              <div className="relative w-full md:w-64">
                <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search symbol or name..."
                  className="pl-8 pr-8"
                  value={search}
                  onChange={handleSearchChange}
                />
                {search && (
                  <button
                    onClick={() => { setSearch(""); setPage(1); }}
                    className="absolute right-2 top-2.5 text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
              <Select value={exchange} onValueChange={handleExchangeChange}>
                <SelectTrigger className="w-[130px]">
                  <SelectValue placeholder="Exchange" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Exch</SelectItem>
                  <SelectItem value="NSE">NSE</SelectItem>
                  <SelectItem value="BSE">BSE</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              {isSearching
                ? `${filteredStocks.length} result${filteredStocks.length !== 1 ? "s" : ""} for "${search}"`
                : `Showing ${data ? (page - 1) * limit + 1 : 0}–${data ? Math.min(page * limit, data.total) : 0} of ${data?.total || 0}`}
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="border-y">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6">Symbol</TableHead>
                  <TableHead>Price</TableHead>
                  <TableHead>Change</TableHead>
                  <TableHead>Volume</TableHead>
                  <TableHead>RSI</TableHead>
                  <TableHead>MACD</TableHead>
                  <TableHead>Trend</TableHead>
                  <TableHead className="w-10"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  Array.from({ length: 10 }).map((_, i) => (
                    <TableRow key={i}>
                      <TableCell className="pl-6"><Skeleton className="h-5 w-20" /></TableCell>
                      <TableCell><Skeleton className="h-5 w-16" /></TableCell>
                      <TableCell><Skeleton className="h-5 w-24" /></TableCell>
                      <TableCell><Skeleton className="h-5 w-20" /></TableCell>
                      <TableCell><Skeleton className="h-5 w-12" /></TableCell>
                      <TableCell><Skeleton className="h-5 w-16" /></TableCell>
                      <TableCell><Skeleton className="h-5 w-20" /></TableCell>
                      <TableCell><Skeleton className="h-5 w-7" /></TableCell>
                    </TableRow>
                  ))
                ) : displayStocks.length === 0 && isSearching ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center py-12 text-muted-foreground">
                      No stocks match "{search}"
                    </TableCell>
                  </TableRow>
                ) : displayStocks.map((stock) => (
                  <TableRow key={stock.id}>
                    <TableCell className="pl-6">
                      <div className="flex flex-col">
                        <Link href={`/stocks/${stock.symbol}`} className="font-medium hover:underline hover:text-primary">
                          {stock.symbol}
                        </Link>
                        <span className="text-xs text-muted-foreground truncate max-w-[200px]">{stock.name}</span>
                      </div>
                    </TableCell>
                    <TableCell className="font-mono">₹{stock.currentPrice.toFixed(2)}</TableCell>
                    <TableCell>
                      <PriceChange change={stock.change} changePct={stock.changePct} />
                    </TableCell>
                    <TableCell className="font-mono">
                      {(stock.volume / 1000000).toFixed(2)}M
                      {stock.indicators.volumeRatio && stock.indicators.volumeRatio > 1.5 && (
                        <Badge variant="outline" className="ml-2 bg-yellow-500/10 text-yellow-500 border-yellow-500/20 px-1 py-0 text-[10px]">
                          Vol Spike
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <RsiBadge value={stock.indicators.rsi14} />
                    </TableCell>
                    <TableCell>
                      {stock.indicators.macdHistogram ? (
                        <span className={stock.indicators.macdHistogram > 0 ? "text-green-500" : "text-red-500"}>
                          {stock.indicators.macdHistogram > 0 ? "Bullish" : "Bearish"}
                        </span>
                      ) : "-"}
                    </TableCell>
                    <TableCell>
                      {stock.currentPrice > (stock.indicators.ema50 || Infinity) ? (
                        <span className="text-green-500 text-xs">Above EMA50</span>
                      ) : (
                        <span className="text-red-500 text-xs">Below EMA50</span>
                      )}
                    </TableCell>
                    <TableCell className="pr-4">
                      <WatchButton symbol={stock.symbol} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {!isSearching && (
            <div className="flex items-center justify-end space-x-2 p-4">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={page === 1 || isLoading}
              >
                <ChevronLeft className="h-4 w-4 mr-1" /> Prev
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage(p => p + 1)}
                disabled={!data || page * limit >= data.total || isLoading}
              >
                Next <ChevronRight className="h-4 w-4 ml-1" />
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
