import React, { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { toast } from "sonner";
import { TrendingUp, TrendingDown, Loader2, CheckCircle2, AlertCircle, Wallet } from "lucide-react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

interface Props {
  open: boolean;
  onClose: () => void;
  symbol: string;
  name?: string;
  currentPrice?: number;
  suggestedTarget?: number;
  suggestedStop?: number;
  defaultSide?: "BUY" | "SELL";
}

interface FundsData {
  cash?: string; marginused?: string; marginavail?: string;
  brkcollamt?: string; peak_mar?: string;
}

type PriceType = "LMT" | "MKT" | "SL-LMT" | "SL-MKT";
type Product = "C" | "M" | "H";

export function OrderDialog({
  open, onClose, symbol, name, currentPrice, suggestedTarget, suggestedStop, defaultSide = "BUY",
}: Props) {
  const qc = useQueryClient();
  const [side, setSide] = useState<"BUY" | "SELL">(defaultSide);
  const [priceType, setPriceType] = useState<PriceType>("LMT");
  const [product, setProduct] = useState<Product>("C");
  const [qty, setQty] = useState("1");
  const [price, setPrice] = useState(currentPrice ? currentPrice.toFixed(2) : "");
  const [triggerPrice, setTriggerPrice] = useState("");
  const [result, setResult] = useState<{ ok: boolean; orderId?: string; error?: string } | null>(null);

  useEffect(() => {
    if (open) {
      setSide(defaultSide);
      setPrice(currentPrice ? currentPrice.toFixed(2) : "");
      setResult(null);
    }
  }, [open, defaultSide, currentPrice]);

  const { data: liveStatus } = useQuery<{ connected: boolean; wsReady: boolean }>({
    queryKey: ["live-status"],
    queryFn: async () => { const r = await fetch(`${BASE}/api/live/status`); return r.json(); },
    staleTime: 10_000,
  });

  const { data: funds } = useQuery<FundsData>({
    queryKey: ["live-funds"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/live/funds`);
      if (!r.ok) throw new Error("no funds");
      return r.json();
    },
    enabled: !!(liveStatus?.connected),
    staleTime: 30_000,
  });

  const { data: liveQuote } = useQuery<{ lp: number }>({
    queryKey: ["live-quote", symbol],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/live/quote/${symbol}`);
      if (!r.ok) throw new Error("no quote");
      return r.json();
    },
    enabled: !!(liveStatus?.connected && liveStatus?.wsReady && symbol),
    refetchInterval: 5_000,
    staleTime: 4_000,
  });

  const placeMutation = useMutation({
    mutationFn: async () => {
      const body = {
        symbol,
        transactionType: side === "BUY" ? "B" : "S",
        quantity: parseInt(qty),
        price: parseFloat(price) || 0,
        triggerPrice: triggerPrice ? parseFloat(triggerPrice) : undefined,
        product,
        priceType,
        remarks: "IndiaSwingTrader",
      };
      const r = await fetch(`${BASE}/api/live/order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error ?? "Order failed");
      return data;
    },
    onSuccess: (data) => {
      setResult({ ok: true, orderId: data.orderId });
      toast.success(`Order placed! ID: ${data.orderId}`);
      qc.invalidateQueries({ queryKey: ["live-orders"] });
      // Also save to journal
      fetch(`${BASE}/api/journal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol,
          name: name ?? symbol,
          direction: side,
          setup: "Manual",
          entryPrice: parseFloat(price) || currentPrice || 0,
          quantity: parseInt(qty),
          targetPrice: suggestedTarget,
          stopLoss: suggestedStop,
          shoonyaOrderId: data.orderId,
        }),
      }).then(() => qc.invalidateQueries({ queryKey: ["journal"] }));
    },
    onError: (err: Error) => {
      setResult({ ok: false, error: err.message });
      toast.error(err.message);
    },
  });

  const displayPrice = liveQuote?.lp ?? currentPrice ?? 0;
  const estQty = parseInt(qty) || 0;
  const estPrice = parseFloat(price) || displayPrice;
  const estValue = estQty * estPrice;
  const availCash = funds ? parseFloat(funds.marginavail ?? funds.cash ?? "0") : null;
  const needsTrigger = priceType === "SL-LMT" || priceType === "SL-MKT";
  const isMkt = priceType === "MKT" || priceType === "SL-MKT";
  const isConnected = !!(liveStatus?.connected);

  return (
    <Dialog open={open} onOpenChange={v => !v && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="font-mono font-bold text-lg">{symbol}</span>
            {name && <span className="text-sm font-normal text-muted-foreground truncate">{name}</span>}
          </DialogTitle>
        </DialogHeader>

        {!isConnected ? (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <AlertCircle className="h-10 w-10 text-amber-400" />
            <div>
              <p className="font-semibold">Shoonya not connected</p>
              <p className="text-sm text-muted-foreground mt-1">
                Add Shoonya credentials to enable live trading.
              </p>
            </div>
          </div>
        ) : result?.ok ? (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <CheckCircle2 className="h-10 w-10 text-emerald-400" />
            <div>
              <p className="font-semibold text-emerald-400">Order Placed!</p>
              <p className="text-sm text-muted-foreground mt-1">Order ID: <span className="font-mono">{result.orderId}</span></p>
            </div>
            <Button onClick={onClose} className="mt-2">Done</Button>
          </div>
        ) : (
          <>
            {/* Live price */}
            <div className="flex items-center justify-between mb-1">
              <div className="flex items-center gap-2">
                <span className="text-2xl font-bold font-mono">
                  ₹{displayPrice.toFixed(2)}
                </span>
                {liveStatus?.wsReady && (
                  <span className="flex items-center gap-1 text-[10px] font-bold text-emerald-400 bg-emerald-950/50 border border-emerald-500/30 px-1.5 py-0.5 rounded-full">
                    <span className="animate-pulse h-1.5 w-1.5 bg-emerald-400 rounded-full inline-block" />
                    LIVE
                  </span>
                )}
              </div>
              {availCash !== null && (
                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Wallet className="h-3 w-3" />
                  <span>₹{availCash.toLocaleString("en-IN", { maximumFractionDigits: 0 })} avail</span>
                </div>
              )}
            </div>

            {/* BUY / SELL toggle */}
            <Tabs value={side} onValueChange={v => setSide(v as "BUY" | "SELL")}>
              <TabsList className="w-full">
                <TabsTrigger value="BUY" className="flex-1 data-[state=active]:bg-emerald-600 data-[state=active]:text-white gap-1.5">
                  <TrendingUp className="h-3.5 w-3.5" /> BUY
                </TabsTrigger>
                <TabsTrigger value="SELL" className="flex-1 data-[state=active]:bg-rose-600 data-[state=active]:text-white gap-1.5">
                  <TrendingDown className="h-3.5 w-3.5" /> SELL
                </TabsTrigger>
              </TabsList>
            </Tabs>

            <div className="grid grid-cols-2 gap-3 mt-1">
              {/* Product */}
              <div className="space-y-1">
                <Label className="text-xs">Product</Label>
                <Select value={product} onValueChange={v => setProduct(v as Product)}>
                  <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="C">CNC (Delivery)</SelectItem>
                    <SelectItem value="M">MIS (Intraday)</SelectItem>
                    <SelectItem value="H">NRML (F&O)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Order type */}
              <div className="space-y-1">
                <Label className="text-xs">Order Type</Label>
                <Select value={priceType} onValueChange={v => setPriceType(v as PriceType)}>
                  <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="LMT">Limit</SelectItem>
                    <SelectItem value="MKT">Market</SelectItem>
                    <SelectItem value="SL-LMT">SL-Limit</SelectItem>
                    <SelectItem value="SL-MKT">SL-Market</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Quantity */}
              <div className="space-y-1">
                <Label className="text-xs">Quantity</Label>
                <Input
                  className="h-9 font-mono text-sm"
                  type="number" min="1" step="1"
                  value={qty}
                  onChange={e => setQty(e.target.value)}
                />
              </div>

              {/* Price */}
              <div className="space-y-1">
                <Label className="text-xs">{isMkt ? "Price (auto)" : "Price (₹)"}</Label>
                <Input
                  className="h-9 font-mono text-sm"
                  type="number" min="0" step="0.05"
                  value={isMkt ? displayPrice.toFixed(2) : price}
                  onChange={e => setPrice(e.target.value)}
                  disabled={isMkt}
                />
              </div>

              {/* Trigger price (only for SL orders) */}
              {needsTrigger && (
                <div className="space-y-1 col-span-2">
                  <Label className="text-xs">Trigger Price (₹)</Label>
                  <Input
                    className="h-9 font-mono text-sm"
                    type="number" min="0" step="0.05"
                    placeholder="Stop trigger price"
                    value={triggerPrice}
                    onChange={e => setTriggerPrice(e.target.value)}
                  />
                </div>
              )}
            </div>

            <Separator className="my-1" />

            {/* Order summary */}
            <div className="bg-muted/30 rounded-lg p-3 space-y-1 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Est. Value</span>
                <span className="font-mono font-semibold">
                  ₹{estValue.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                </span>
              </div>
              {suggestedTarget && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Target</span>
                  <span className="font-mono text-emerald-400">₹{suggestedTarget.toFixed(2)}</span>
                </div>
              )}
              {suggestedStop && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Stop Loss</span>
                  <span className="font-mono text-rose-400">₹{suggestedStop.toFixed(2)}</span>
                </div>
              )}
              {availCash !== null && estValue > availCash && (
                <div className="flex items-center gap-1 text-amber-400 text-xs mt-1">
                  <AlertCircle className="h-3 w-3" />
                  Insufficient margin
                </div>
              )}
            </div>

            {result?.error && (
              <div className="flex items-center gap-2 text-rose-400 text-sm bg-rose-950/30 border border-rose-500/20 rounded p-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {result.error}
              </div>
            )}

            <DialogFooter>
              <Button variant="outline" onClick={onClose}>Cancel</Button>
              <Button
                onClick={() => placeMutation.mutate()}
                disabled={placeMutation.isPending || !qty || (!isMkt && !price)}
                className={side === "BUY" ? "bg-emerald-600 hover:bg-emerald-700 text-white" : "bg-rose-600 hover:bg-rose-700 text-white"}
              >
                {placeMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                Place {side} Order
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
