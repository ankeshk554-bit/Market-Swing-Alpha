import React from "react";
import { useGetWatchlist, useRemoveFromWatchlist } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Link } from "wouter";
import { PriceChange } from "@/components/price-change";
import { RsiBadge } from "@/components/rsi-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Trash2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { getGetWatchlistQueryKey } from "@workspace/api-client-react";

export default function Watchlist() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useGetWatchlist();
  const removeFromWatchlist = useRemoveFromWatchlist();

  const handleRemove = (id: number, symbol: string) => {
    removeFromWatchlist.mutate({ id }, {
      onSuccess: () => {
        toast.success(`${symbol} removed from watchlist`);
        queryClient.invalidateQueries({ queryKey: getGetWatchlistQueryKey() });
      },
      onError: () => {
        toast.error("Failed to remove item");
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Watchlist</h1>
          <p className="text-muted-foreground">Monitor your tracked stocks</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => queryClient.invalidateQueries({ queryKey: getGetWatchlistQueryKey() })}>
          <RefreshCw className="mr-2 h-4 w-4" /> Refresh
        </Button>
      </div>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6">Symbol</TableHead>
                <TableHead>Price</TableHead>
                <TableHead>Today's Change</TableHead>
                <TableHead>P&L (Since Add)</TableHead>
                <TableHead>RSI</TableHead>
                <TableHead>Signal</TableHead>
                <TableHead className="text-right pr-6">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i}>
                    <TableCell className="pl-6"><Skeleton className="h-5 w-20" /></TableCell>
                    <TableCell><Skeleton className="h-5 w-16" /></TableCell>
                    <TableCell><Skeleton className="h-5 w-24" /></TableCell>
                    <TableCell><Skeleton className="h-5 w-24" /></TableCell>
                    <TableCell><Skeleton className="h-5 w-12" /></TableCell>
                    <TableCell><Skeleton className="h-5 w-20" /></TableCell>
                    <TableCell className="text-right pr-6"><Skeleton className="h-8 w-8 inline-block rounded-md" /></TableCell>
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
                const plPct = (plValue / item.addedPrice) * 100;
                
                return (
                  <TableRow key={item.id}>
                    <TableCell className="pl-6">
                      <div className="flex flex-col">
                        <Link href={`/stocks/${item.symbol}`} className="font-medium hover:underline hover:text-primary">
                          {item.symbol}
                        </Link>
                      </div>
                    </TableCell>
                    <TableCell className="font-mono">₹{item.currentPrice.toFixed(2)}</TableCell>
                    <TableCell>
                      <PriceChange change={item.change} changePct={item.changePct} />
                    </TableCell>
                    <TableCell>
                      <PriceChange change={plValue} changePct={plPct} showIcon={true} />
                    </TableCell>
                    <TableCell>
                      <RsiBadge value={item.indicators?.rsi14} />
                    </TableCell>
                    <TableCell>
                      {item.signalType ? (
                        <span className={item.signalType === "BULLISH" ? "text-green-500 text-xs font-bold" : "text-red-500 text-xs font-bold"}>
                          {item.signalType}
                        </span>
                      ) : "-"}
                    </TableCell>
                    <TableCell className="text-right pr-6">
                      <Button variant="ghost" size="icon" onClick={() => handleRemove(item.id, item.symbol)} disabled={removeFromWatchlist.isPending}>
                        <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
