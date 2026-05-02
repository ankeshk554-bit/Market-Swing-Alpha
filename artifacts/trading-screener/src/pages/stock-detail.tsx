import React from "react";
import { useGetStock, useAddToWatchlist } from "@workspace/api-client-react";
import { useParams } from "wouter";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { PriceChange } from "@/components/price-change";
import { RsiBadge } from "@/components/rsi-badge";
import { BookmarkPlus, Loader2, ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { Link } from "wouter";
import {
  ComposedChart,
  Line,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  Cell
} from 'recharts';

export default function StockDetail() {
  const { symbol } = useParams<{ symbol: string }>();
  const [period, setPeriod] = useState<"1mo"|"3mo"|"6mo"|"1y">("3mo");
  
  const { data, isLoading } = useGetStock(symbol!, { period }, { query: { enabled: !!symbol } });
  const addToWatchlistMutation = useAddToWatchlist();

  const handleAddToWatchlist = () => {
    if (!symbol) return;
    addToWatchlistMutation.mutate({ data: { symbol } }, {
      onSuccess: () => toast.success(`${symbol} added to watchlist`),
      onError: () => toast.error("Failed to add to watchlist")
    });
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-32" />
        <Skeleton className="h-[400px] w-full" />
      </div>
    );
  }

  if (!data) return <div>Stock not found</div>;

  const stock = data.stock;
  
  // Custom tooltip for the chart
  const CustomTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      const data = payload[0].payload;
      return (
        <div className="bg-popover border border-border p-3 rounded-md shadow-lg text-sm font-mono">
          <p className="font-bold mb-2 text-foreground">{label}</p>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1">
            <span className="text-muted-foreground">O:</span> <span className={data.close >= data.open ? "text-green-500" : "text-red-500"}>{data.open.toFixed(2)}</span>
            <span className="text-muted-foreground">H:</span> <span className="text-foreground">{data.high.toFixed(2)}</span>
            <span className="text-muted-foreground">L:</span> <span className="text-foreground">{data.low.toFixed(2)}</span>
            <span className="text-muted-foreground">C:</span> <span className={data.close >= data.open ? "text-green-500" : "text-red-500"}>{data.close.toFixed(2)}</span>
            <span className="text-muted-foreground">V:</span> <span className="text-foreground">{(data.volume / 1000).toFixed(0)}k</span>
          </div>
        </div>
      );
    }
    return null;
  };

  // Data preparation for chart: Recharts doesn't have Candlestick natively. 
  // We'll use a Bar chart where we simulate it with custom shapes or just use Bar for body and error bars for wicks.
  // For simplicity and stability in this environment, we map to simple line or customized bar.
  // Actually, we can use Bar for the open-close difference.
  const chartData = data.history.map(d => ({
    ...d,
    bodyStart: Math.min(d.open, d.close),
    bodyEnd: Math.max(d.open, d.close),
    isBullish: d.close >= d.open,
    dateStr: d.date.split('T')[0]
  }));

  // Min/Max for Y axis
  const minLow = Math.min(...chartData.map(d => d.low)) * 0.98;
  const maxHigh = Math.max(...chartData.map(d => d.high)) * 1.02;

  return (
    <div className="space-y-6 pb-20">
      <div className="flex items-center text-sm text-muted-foreground mb-4">
        <Link href="/stocks" className="hover:text-primary flex items-center"><ArrowLeft className="h-4 w-4 mr-1"/> Back to list</Link>
      </div>

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-3xl font-bold tracking-tight">{stock.symbol}</h1>
            <Badge variant="outline">{stock.exchange}</Badge>
            <Badge variant="secondary">{stock.sector}</Badge>
            {stock.signalType && (
              <Badge variant={stock.signalType === "BULLISH" ? "default" : "destructive"}>
                {stock.setupName || stock.signalType}
              </Badge>
            )}
          </div>
          <p className="text-muted-foreground mt-1">{stock.name}</p>
        </div>

        <div className="flex items-center gap-4">
          <div className="text-right">
            <div className="text-3xl font-bold font-mono">₹{stock.currentPrice.toFixed(2)}</div>
            <PriceChange change={stock.change} changePct={stock.changePct} className="justify-end text-lg" />
          </div>
          <Button onClick={handleAddToWatchlist} disabled={addToWatchlistMutation.isPending} variant="outline">
            {addToWatchlistMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookmarkPlus className="h-4 w-4 mr-2" />}
            Watchlist
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        <div className="lg:col-span-3 space-y-6">
          <Card>
            <CardHeader className="py-4 border-b flex flex-row items-center justify-between">
              <CardTitle className="text-lg">Price Chart</CardTitle>
              <div className="flex gap-2">
                {(["1mo", "3mo", "6mo", "1y"] as const).map(p => (
                  <Button 
                    key={p} 
                    variant={period === p ? "default" : "ghost"} 
                    size="sm" 
                    onClick={() => setPeriod(p)}
                    className="h-7 px-3 text-xs"
                  >
                    {p}
                  </Button>
                ))}
              </div>
            </CardHeader>
            <CardContent className="pt-6">
              <div className="h-[400px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={chartData} margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                    <XAxis 
                      dataKey="dateStr" 
                      tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={30}
                    />
                    <YAxis 
                      domain={[minLow, maxHigh]} 
                      tickFormatter={(val) => `₹${val.toFixed(0)}`}
                      tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
                      tickLine={false}
                      axisLine={false}
                      orientation="right"
                    />
                    <RechartsTooltip content={<CustomTooltip />} />
                    
                    {/* EMA Lines */}
                    <Line type="monotone" dataKey="close" stroke="transparent" dot={false} activeDot={false} />
                    
                    {/* Fake Candlestick via Bar where we just show high/low as error-bar-like or just color coding the close line */}
                    {/* Recharts lacks native Candlestick, we'll plot a bar chart spanning from open to close */}
                    <Bar dataKey="bodyEnd" barSize={8}>
                      {chartData.map((entry, index) => (
                        <Cell 
                          key={`cell-${index}`} 
                          fill={entry.isBullish ? 'rgb(34, 197, 94)' : 'rgb(239, 68, 68)'} 
                        />
                      ))}
                    </Bar>
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Trade Analysis</CardTitle>
            </CardHeader>
            <CardContent>
              {data.analysis ? (
                <div className="prose dark:prose-invert max-w-none text-sm text-muted-foreground whitespace-pre-wrap">
                  {data.analysis}
                </div>
              ) : (
                <div className="text-sm text-muted-foreground text-center py-8">
                  No specific trade setup detected for this stock currently.
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Key Levels</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex justify-between items-center border-b pb-2">
                <span className="text-muted-foreground text-sm">Target</span>
                <span className="font-mono font-bold text-green-500">{data.targetPrice ? `₹${data.targetPrice.toFixed(2)}` : '-'}</span>
              </div>
              <div className="flex justify-between items-center border-b pb-2">
                <span className="text-muted-foreground text-sm">Support</span>
                <span className="font-mono font-medium">{data.supportLevel ? `₹${data.supportLevel.toFixed(2)}` : '-'}</span>
              </div>
              <div className="flex justify-between items-center border-b pb-2">
                <span className="text-muted-foreground text-sm">Resistance</span>
                <span className="font-mono font-medium">{data.resistanceLevel ? `₹${data.resistanceLevel.toFixed(2)}` : '-'}</span>
              </div>
              <div className="flex justify-between items-center border-b pb-2">
                <span className="text-muted-foreground text-sm">Stop Loss</span>
                <span className="font-mono font-bold text-red-500">{data.stopLoss ? `₹${data.stopLoss.toFixed(2)}` : '-'}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground text-sm">Risk/Reward</span>
                <span className="font-mono font-medium text-primary">{data.riskRewardRatio ? `1:${data.riskRewardRatio.toFixed(1)}` : '-'}</span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Indicators</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex justify-between items-center border-b pb-2">
                <span className="text-muted-foreground text-sm">RSI (14)</span>
                <RsiBadge value={stock.indicators.rsi14} />
              </div>
              <div className="flex justify-between items-center border-b pb-2">
                <span className="text-muted-foreground text-sm">MACD</span>
                <span className={stock.indicators.macdHistogram && stock.indicators.macdHistogram > 0 ? "text-green-500 font-mono text-sm" : "text-red-500 font-mono text-sm"}>
                  {stock.indicators.macdLine?.toFixed(2)}
                </span>
              </div>
              <div className="flex justify-between items-center border-b pb-2">
                <span className="text-muted-foreground text-sm">ADX (14)</span>
                <span className="font-mono text-sm">{stock.indicators.adx14?.toFixed(2) || '-'}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground text-sm">Volume Ratio</span>
                <span className="font-mono text-sm">{stock.indicators.volumeRatio?.toFixed(1) || '-'}x</span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Moving Averages</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex justify-between items-center border-b pb-2">
                <span className="text-muted-foreground text-sm">EMA 20</span>
                <span className="font-mono text-sm">₹{stock.indicators.ema20?.toFixed(2) || '-'}</span>
              </div>
              <div className="flex justify-between items-center border-b pb-2">
                <span className="text-muted-foreground text-sm">EMA 50</span>
                <span className="font-mono text-sm">₹{stock.indicators.ema50?.toFixed(2) || '-'}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground text-sm">EMA 200</span>
                <span className="font-mono text-sm">₹{stock.indicators.ema200?.toFixed(2) || '-'}</span>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
