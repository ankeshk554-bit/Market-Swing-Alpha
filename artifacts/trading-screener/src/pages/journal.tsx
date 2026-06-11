import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import {
  BookOpen, TrendingUp, TrendingDown, Plus, CheckCircle2,
  Trash2, Edit3, Loader2, X, BarChart3, Target,
} from "lucide-react";
import { Link } from "wouter";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

interface JournalEntry {
  id: number;
  symbol: string;
  name: string;
  direction: "BUY" | "SELL";
  setup: string;
  entryPrice: number;
  exitPrice: number | null;
  quantity: number;
  targetPrice: number | null;
  stopLoss: number | null;
  status: "OPEN" | "CLOSED" | "CANCELLED";
  pnl: number | null;
  pnlPct: number | null;
  shoonyaOrderId: string | null;
  notes: string | null;
  enteredAt: string;
  exitedAt: string | null;
}

const SETUPS = [
  "Manual", "RSI Oversold Bounce", "Golden Cross", "MACD Crossover",
  "Volume Breakout", "Bollinger Band Squeeze", "VWAP Pullback", "Swing Low",
];

function fmtCcy(v: number) {
  return `₹${Math.abs(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}
function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "2-digit" });
}

export default function Journal() {
  const qc = useQueryClient();
  const [addOpen, setAddOpen] = useState(false);
  const [closeDialogEntry, setCloseDialogEntry] = useState<JournalEntry | null>(null);
  const [exitPrice, setExitPrice] = useState("");
  const [statusTab, setStatusTab] = useState<"ALL" | "OPEN" | "CLOSED">("ALL");

  // ── Fetch ──────────────────────────────────────────────────────────────────
  const { data: entries = [], isLoading } = useQuery<JournalEntry[]>({
    queryKey: ["journal"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/journal`);
      if (!r.ok) throw new Error("Failed to load journal");
      return r.json();
    },
    refetchInterval: 30_000,
    staleTime: 15_000,
  });

  // ── Add entry ──────────────────────────────────────────────────────────────
  const [form, setForm] = useState({
    symbol: "", name: "", direction: "BUY", setup: "Manual",
    entryPrice: "", quantity: "1", targetPrice: "", stopLoss: "", notes: "",
  });

  const addMutation = useMutation({
    mutationFn: async () => {
      const r = await fetch(`${BASE}/api/journal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: form.symbol.toUpperCase(),
          name: form.name,
          direction: form.direction,
          setup: form.setup,
          entryPrice: parseFloat(form.entryPrice),
          quantity: parseInt(form.quantity),
          targetPrice: form.targetPrice ? parseFloat(form.targetPrice) : undefined,
          stopLoss: form.stopLoss ? parseFloat(form.stopLoss) : undefined,
          notes: form.notes || undefined,
        }),
      });
      if (!r.ok) { const d = await r.json(); throw new Error(d.error ?? "Failed"); }
      return r.json();
    },
    onSuccess: () => {
      toast.success("Trade logged to journal");
      setAddOpen(false);
      setForm({ symbol: "", name: "", direction: "BUY", setup: "Manual", entryPrice: "", quantity: "1", targetPrice: "", stopLoss: "", notes: "" });
      qc.invalidateQueries({ queryKey: ["journal"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // ── Close trade ────────────────────────────────────────────────────────────
  const closeMutation = useMutation({
    mutationFn: async ({ id, ep }: { id: number; ep: number }) => {
      const r = await fetch(`${BASE}/api/journal/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exitPrice: ep, status: "CLOSED" }),
      });
      if (!r.ok) { const d = await r.json(); throw new Error(d.error ?? "Failed"); }
      return r.json();
    },
    onSuccess: (data) => {
      toast.success(`Trade closed — P&L: ${data.pnl >= 0 ? "+" : ""}₹${data.pnl?.toFixed(2)}`);
      setCloseDialogEntry(null);
      setExitPrice("");
      qc.invalidateQueries({ queryKey: ["journal"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // ── Delete ─────────────────────────────────────────────────────────────────
  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      const r = await fetch(`${BASE}/api/journal/${id}`, { method: "DELETE" });
      if (!r.ok) throw new Error("Delete failed");
    },
    onSuccess: () => { toast.success("Entry deleted"); qc.invalidateQueries({ queryKey: ["journal"] }); },
    onError: (e: Error) => toast.error(e.message),
  });

  // ── Stats ──────────────────────────────────────────────────────────────────
  const closed = entries.filter(e => e.status === "CLOSED");
  const open = entries.filter(e => e.status === "OPEN");
  const totalPnl = closed.reduce((s, e) => s + (e.pnl ?? 0), 0);
  const winners = closed.filter(e => (e.pnl ?? 0) > 0);
  const winRate = closed.length ? (winners.length / closed.length) * 100 : 0;
  const avgWin = winners.length ? winners.reduce((s, e) => s + (e.pnlPct ?? 0), 0) / winners.length : 0;
  const losers = closed.filter(e => (e.pnl ?? 0) <= 0);
  const avgLoss = losers.length ? Math.abs(losers.reduce((s, e) => s + (e.pnlPct ?? 0), 0) / losers.length) : 0;

  const filtered = statusTab === "ALL" ? entries
    : statusTab === "OPEN" ? open : closed;

  return (
    <div className="space-y-6 pb-20">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Trade Journal</h1>
          <p className="text-muted-foreground mt-1">Track all your trades, P&amp;L, and performance</p>
        </div>
        <Button onClick={() => setAddOpen(true)} className="gap-2">
          <Plus className="h-4 w-4" /> Log Trade
        </Button>
      </div>

      {/* Stats row */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[
          { label: "Open Trades", value: open.length, color: "text-blue-400" },
          { label: "Total P&L", value: `${totalPnl >= 0 ? "+" : ""}${fmtCcy(totalPnl)}`, color: totalPnl >= 0 ? "text-emerald-400" : "text-rose-400" },
          { label: "Win Rate", value: `${winRate.toFixed(0)}%`, color: "text-purple-400" },
          { label: "Avg Win", value: `+${avgWin.toFixed(1)}%`, color: "text-emerald-400" },
          { label: "Avg Loss", value: `-${avgLoss.toFixed(1)}%`, color: "text-rose-400" },
        ].map(c => (
          <Card key={c.label} className="py-3 px-4">
            <div className="text-xs text-muted-foreground">{c.label}</div>
            <div className={`text-xl font-bold font-mono mt-0.5 ${c.color}`}>{c.value}</div>
          </Card>
        ))}
      </div>

      {/* Table */}
      <Card>
        <CardHeader className="pb-3 border-b">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-blue-400" />
              <span className="font-semibold">Journal Entries</span>
              <Badge variant="outline" className="text-xs">{entries.length}</Badge>
            </div>
            <Tabs value={statusTab} onValueChange={v => setStatusTab(v as any)}>
              <TabsList className="h-7">
                <TabsTrigger value="ALL" className="text-xs px-2.5">All</TabsTrigger>
                <TabsTrigger value="OPEN" className="text-xs px-2.5">Open ({open.length})</TabsTrigger>
                <TabsTrigger value="CLOSED" className="text-xs px-2.5">Closed ({closed.length})</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-4 space-y-2">{[...Array(4)].map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
          ) : !filtered.length ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center text-muted-foreground">
              <BookOpen className="h-10 w-10 opacity-30" />
              <p className="text-sm">No entries yet. Start logging your trades!</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Symbol</TableHead>
                    <TableHead>Side</TableHead>
                    <TableHead>Setup</TableHead>
                    <TableHead>Qty</TableHead>
                    <TableHead>Entry</TableHead>
                    <TableHead>Exit</TableHead>
                    <TableHead>Target / SL</TableHead>
                    <TableHead>P&L</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map(e => (
                    <TableRow key={e.id} className="hover:bg-muted/20">
                      <TableCell>
                        <Link href={`/stocks/${e.symbol}`} className="hover:text-primary">
                          <div className="font-medium">{e.symbol}</div>
                          {e.shoonyaOrderId && (
                            <div className="text-[9px] text-muted-foreground/60 font-mono">#{e.shoonyaOrderId}</div>
                          )}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <Badge className={`text-xs ${e.direction === "BUY" ? "bg-emerald-950/50 text-emerald-400 border-emerald-500/30" : "bg-rose-950/50 text-rose-400 border-rose-500/30"}`} variant="outline">
                          {e.direction === "BUY" ? <TrendingUp className="h-2.5 w-2.5 mr-1" /> : <TrendingDown className="h-2.5 w-2.5 mr-1" />}
                          {e.direction}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{e.setup}</TableCell>
                      <TableCell className="font-mono text-sm">{e.quantity}</TableCell>
                      <TableCell className="font-mono text-sm">₹{e.entryPrice.toFixed(2)}</TableCell>
                      <TableCell className="font-mono text-sm">{e.exitPrice ? `₹${e.exitPrice.toFixed(2)}` : "—"}</TableCell>
                      <TableCell>
                        {(e.targetPrice || e.stopLoss) ? (
                          <div className="text-xs space-y-0.5">
                            {e.targetPrice && <div className="text-emerald-400"><Target className="h-2.5 w-2.5 inline mr-0.5" />₹{e.targetPrice.toFixed(2)}</div>}
                            {e.stopLoss && <div className="text-rose-400">SL ₹{e.stopLoss.toFixed(2)}</div>}
                            {e.targetPrice && e.stopLoss && (() => {
                              const reward = Math.abs(e.targetPrice - e.entryPrice);
                              const risk = Math.abs(e.entryPrice - e.stopLoss);
                              const rr = risk > 0 ? reward / risk : null;
                              return rr != null ? (
                                <div className="text-muted-foreground/70 font-mono mt-0.5">R:R {rr.toFixed(1)}x</div>
                              ) : null;
                            })()}
                          </div>
                        ) : <span className="text-muted-foreground/40">—</span>}
                      </TableCell>
                      <TableCell>
                        {e.pnl != null ? (
                          <div>
                            <div className={`font-mono font-bold text-sm ${e.pnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                              {e.pnl >= 0 ? "+" : ""}{fmtCcy(e.pnl)}
                            </div>
                            <div className={`text-[10px] ${e.pnlPct! >= 0 ? "text-emerald-400/70" : "text-rose-400/70"}`}>
                              {e.pnlPct! >= 0 ? "+" : ""}{e.pnlPct?.toFixed(2)}%
                            </div>
                          </div>
                        ) : e.status === "OPEN" ? (
                          <span className="text-xs text-muted-foreground italic">Unrealised</span>
                        ) : <span className="text-muted-foreground/40">—</span>}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{fmtDate(e.enteredAt)}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`text-[10px] px-1.5 ${
                          e.status === "OPEN" ? "border-blue-500/40 text-blue-400" :
                          e.status === "CLOSED" ? "border-emerald-500/40 text-emerald-400" :
                          "border-muted text-muted-foreground"
                        }`}>{e.status}</Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          {e.status === "OPEN" && (
                            <Button
                              size="sm" variant="outline"
                              className="h-6 px-2 text-[10px] text-emerald-400 border-emerald-500/30 hover:bg-emerald-950/30"
                              onClick={() => { setCloseDialogEntry(e); setExitPrice(e.entryPrice.toFixed(2)); }}
                            >
                              <CheckCircle2 className="h-3 w-3 mr-0.5" />Close
                            </Button>
                          )}
                          <Button
                            size="sm" variant="ghost"
                            className="h-6 w-6 p-0 text-muted-foreground hover:text-rose-400"
                            onClick={() => deleteMutation.mutate(e.id)}
                            disabled={deleteMutation.isPending}
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Add Trade Dialog ──────────────────────────────────────────────────── */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Log a Trade</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Symbol *</Label>
              <Input className="h-9 font-mono uppercase" placeholder="TCS" value={form.symbol} onChange={e => setForm(p => ({ ...p, symbol: e.target.value }))} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Company Name</Label>
              <Input className="h-9" placeholder="Tata Consultancy Services" value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Direction *</Label>
              <Select value={form.direction} onValueChange={v => setForm(p => ({ ...p, direction: v }))}>
                <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="BUY">BUY</SelectItem>
                  <SelectItem value="SELL">SELL</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Setup</Label>
              <Select value={form.setup} onValueChange={v => setForm(p => ({ ...p, setup: v }))}>
                <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>{SETUPS.map(s => <SelectItem key={s} value={s} className="text-xs">{s}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Entry Price (₹) *</Label>
              <Input className="h-9 font-mono" type="number" step="0.05" placeholder="0.00" value={form.entryPrice} onChange={e => setForm(p => ({ ...p, entryPrice: e.target.value }))} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Quantity *</Label>
              <Input className="h-9 font-mono" type="number" min="1" placeholder="1" value={form.quantity} onChange={e => setForm(p => ({ ...p, quantity: e.target.value }))} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Target Price (₹)</Label>
              <Input className="h-9 font-mono" type="number" step="0.05" placeholder="Optional" value={form.targetPrice} onChange={e => setForm(p => ({ ...p, targetPrice: e.target.value }))} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Stop Loss (₹)</Label>
              <Input className="h-9 font-mono" type="number" step="0.05" placeholder="Optional" value={form.stopLoss} onChange={e => setForm(p => ({ ...p, stopLoss: e.target.value }))} />
            </div>
            {form.entryPrice && form.targetPrice && form.stopLoss && (() => {
              const entry = parseFloat(form.entryPrice);
              const target = parseFloat(form.targetPrice);
              const sl = parseFloat(form.stopLoss);
              if (!isNaN(entry) && !isNaN(target) && !isNaN(sl) && entry > 0) {
                const reward = Math.abs(target - entry);
                const risk = Math.abs(entry - sl);
                const rr = risk > 0 ? reward / risk : null;
                const isGoodRR = rr != null && rr >= 2;
                return (
                  <div className={`col-span-2 flex items-center justify-between rounded-md px-3 py-2 text-sm font-medium border ${isGoodRR ? "bg-emerald-950/30 border-emerald-500/30 text-emerald-400" : rr && rr >= 1 ? "bg-amber-950/30 border-amber-500/30 text-amber-400" : "bg-rose-950/20 border-rose-500/20 text-rose-400"}`}>
                    <span>Risk:Reward</span>
                    <span className="font-mono font-bold">
                      {rr != null ? `1 : ${rr.toFixed(2)}` : "—"}
                      {rr != null && <span className="ml-2 text-xs opacity-70">{isGoodRR ? "✓ Good setup" : rr >= 1 ? "⚠ Marginal" : "✗ Poor R:R"}</span>}
                    </span>
                  </div>
                );
              }
              return null;
            })()}
            <div className="space-y-1 col-span-2">
              <Label className="text-xs">Notes</Label>
              <Input className="h-9" placeholder="Optional notes..." value={form.notes} onChange={e => setForm(p => ({ ...p, notes: e.target.value }))} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button
              onClick={() => addMutation.mutate()}
              disabled={addMutation.isPending || !form.symbol || !form.entryPrice || !form.quantity}
            >
              {addMutation.isPending && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              Save Entry
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Close Trade Dialog ────────────────────────────────────────────────── */}
      <Dialog open={!!closeDialogEntry} onOpenChange={v => !v && setCloseDialogEntry(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Close Trade — {closeDialogEntry?.symbol}</DialogTitle>
          </DialogHeader>
          {closeDialogEntry && (
            <div className="space-y-3">
              <div className="bg-muted/30 rounded-lg p-3 text-sm space-y-1">
                <div className="flex justify-between"><span className="text-muted-foreground">Entry</span><span className="font-mono">₹{closeDialogEntry.entryPrice.toFixed(2)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Qty</span><span className="font-mono">{closeDialogEntry.quantity}</span></div>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Exit Price (₹)</Label>
                <Input
                  className="h-9 font-mono text-base"
                  type="number" step="0.05"
                  value={exitPrice}
                  onChange={e => setExitPrice(e.target.value)}
                  autoFocus
                />
              </div>
              {exitPrice && (
                <div className="bg-muted/30 rounded-lg p-3 text-sm">
                  {(() => {
                    const dir = closeDialogEntry.direction === "BUY" ? 1 : -1;
                    const ep = parseFloat(exitPrice);
                    const pnl = dir * (ep - closeDialogEntry.entryPrice) * closeDialogEntry.quantity;
                    const pct = dir * ((ep - closeDialogEntry.entryPrice) / closeDialogEntry.entryPrice) * 100;
                    return (
                      <div className="flex justify-between items-center">
                        <span className="text-muted-foreground">Estimated P&L</span>
                        <span className={`font-mono font-bold ${pnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                          {pnl >= 0 ? "+" : ""}{fmtCcy(pnl)} ({pct >= 0 ? "+" : ""}{pct.toFixed(2)}%)
                        </span>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCloseDialogEntry(null)}>Cancel</Button>
            <Button
              onClick={() => closeDialogEntry && closeMutation.mutate({ id: closeDialogEntry.id, ep: parseFloat(exitPrice) })}
              disabled={closeMutation.isPending || !exitPrice}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              {closeMutation.isPending && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              Confirm Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
