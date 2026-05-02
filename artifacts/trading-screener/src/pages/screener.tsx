import React, { useState } from "react";
import { useListScreenerPresets, useRunScreener, ScreenerCriteria } from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Link } from "wouter";
import { PriceChange } from "@/components/price-change";
import { RsiBadge } from "@/components/rsi-badge";
import { Play, Loader2, Save, Filter } from "lucide-react";
import { toast } from "sonner";

export default function Screener() {
  const { data: presets } = useListScreenerPresets();
  const runScreenerMutation = useRunScreener();
  
  const [criteria, setCriteria] = useState<ScreenerCriteria>({
    exchange: "ALL",
  });

  const handleRun = () => {
    runScreenerMutation.mutate({ data: criteria }, {
      onSuccess: () => {
        toast.success("Screener run successfully");
      },
      onError: () => {
        toast.error("Failed to run screener");
      }
    });
  };

  const loadPreset = (preset: any) => {
    setCriteria(preset.criteria);
    runScreenerMutation.mutate({ data: preset.criteria });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Screener</h1>
          <p className="text-muted-foreground">Find stocks matching your technical criteria</p>
        </div>
        
        <div className="flex items-center gap-2 overflow-x-auto pb-2 md:pb-0">
          {presets?.presets.map(preset => (
            <Button key={preset.id} variant="outline" size="sm" onClick={() => loadPreset(preset)}>
              {preset.name}
            </Button>
          ))}
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-4">
        <Card className="md:col-span-1">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Filter className="h-4 w-4" /> Filters</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Exchange</Label>
              <Select 
                value={criteria.exchange || "ALL"} 
                onValueChange={(val: any) => setCriteria({ ...criteria, exchange: val })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Exchanges</SelectItem>
                  <SelectItem value="NSE">NSE</SelectItem>
                  <SelectItem value="BSE">BSE</SelectItem>
                </SelectContent>
              </Select>
            </div>
            
            <div className="space-y-2">
              <Label>RSI Range</Label>
              <div className="flex items-center gap-2">
                <Input 
                  type="number" 
                  placeholder="Min" 
                  value={criteria.rsiMin || ""} 
                  onChange={(e) => setCriteria({ ...criteria, rsiMin: e.target.value ? Number(e.target.value) : null })}
                />
                <span>-</span>
                <Input 
                  type="number" 
                  placeholder="Max" 
                  value={criteria.rsiMax || ""} 
                  onChange={(e) => setCriteria({ ...criteria, rsiMax: e.target.value ? Number(e.target.value) : null })}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label>Min Volume Factor</Label>
              <Input 
                type="number" 
                placeholder="e.g. 1.5 (150% of avg)" 
                step="0.1"
                value={criteria.minVolumeFactor || ""} 
                onChange={(e) => setCriteria({ ...criteria, minVolumeFactor: e.target.value ? Number(e.target.value) : null })}
              />
            </div>
            
            <div className="space-y-2">
              <Label>Price Relative to EMA</Label>
              <Select 
                value={criteria.priceAboveEma || "none"} 
                onValueChange={(val: any) => setCriteria({ ...criteria, priceAboveEma: val === "none" ? null : val })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select EMA" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No Filter</SelectItem>
                  <SelectItem value="EMA20">Above EMA 20</SelectItem>
                  <SelectItem value="EMA50">Above EMA 50</SelectItem>
                  <SelectItem value="EMA200">Above EMA 200</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center space-x-2 pt-2">
              <Checkbox 
                id="macd" 
                checked={criteria.macdCrossover || false}
                onCheckedChange={(c) => setCriteria({ ...criteria, macdCrossover: c ? true : null })}
              />
              <Label htmlFor="macd">MACD Bullish Crossover</Label>
            </div>
            
            <div className="flex items-center space-x-2">
              <Checkbox 
                id="bb" 
                checked={criteria.bbBreakout || false}
                onCheckedChange={(c) => setCriteria({ ...criteria, bbBreakout: c ? true : null })}
              />
              <Label htmlFor="bb">Bollinger Band Breakout</Label>
            </div>
            
          </CardContent>
          <CardFooter>
            <Button className="w-full" onClick={handleRun} disabled={runScreenerMutation.isPending}>
              {runScreenerMutation.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Play className="h-4 w-4 mr-2" />}
              Run Screener
            </Button>
          </CardFooter>
        </Card>
        
        <Card className="md:col-span-3">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>Results</CardTitle>
                <CardDescription>
                  {runScreenerMutation.data ? `${runScreenerMutation.data.totalMatched} stocks matched your criteria` : "Run the screener to see results"}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {runScreenerMutation.isPending ? (
              <div className="h-64 flex items-center justify-center">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
              </div>
            ) : runScreenerMutation.data?.results && runScreenerMutation.data.results.length > 0 ? (
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Symbol</TableHead>
                      <TableHead>Price</TableHead>
                      <TableHead>Change</TableHead>
                      <TableHead>RSI (14)</TableHead>
                      <TableHead>Vol Ratio</TableHead>
                      <TableHead>Signal</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {runScreenerMutation.data.results.map((stock) => (
                      <TableRow key={stock.id}>
                        <TableCell>
                          <Link href={`/stocks/${stock.symbol}`} className="font-medium hover:underline hover:text-primary">
                            {stock.symbol}
                          </Link>
                        </TableCell>
                        <TableCell className="font-mono">₹{stock.currentPrice.toFixed(2)}</TableCell>
                        <TableCell>
                          <PriceChange change={stock.change} changePct={stock.changePct} />
                        </TableCell>
                        <TableCell>
                          <RsiBadge value={stock.indicators.rsi14} />
                        </TableCell>
                        <TableCell className="font-mono">
                          {stock.indicators.volumeRatio ? `${stock.indicators.volumeRatio.toFixed(1)}x` : '-'}
                        </TableCell>
                        <TableCell>
                          {stock.signalType ? (
                            <span className={stock.signalType === "BULLISH" ? "text-green-500 text-xs font-bold" : "text-red-500 text-xs font-bold"}>
                              {stock.signalType}
                            </span>
                          ) : "-"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <div className="h-64 flex flex-col items-center justify-center text-muted-foreground bg-muted/20 rounded-md border border-dashed">
                {runScreenerMutation.data ? "No stocks match the current criteria." : "Define criteria and click Run to see opportunities."}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
