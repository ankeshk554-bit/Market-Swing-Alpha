import React, { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Bell, BellOff, Trash2, Plus, TrendingUp, TrendingDown, CheckCircle, Pencil, Loader2 } from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

interface PriceAlert {
  id: number;
  symbol: string;
  name: string;
  targetPrice: number;
  condition: "ABOVE" | "BELOW";
  notes: string | null;
  triggered: boolean;
  triggeredAt: string | null;
  triggeredPrice: number | null;
  active: boolean;
  createdAt: string;
  currentPrice: number | null;
  distancePct: number | null;
}

function usePriceAlerts() {
  return useQuery<{ alerts: PriceAlert[]; total: number }>({
    queryKey: ["price-alerts"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/alerts`);
      if (!r.ok) throw new Error("Failed to fetch alerts");
      return r.json();
    },
    refetchInterval: 60_000,
  });
}

function useCreateAlert() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { symbol: string; targetPrice: number; condition: "ABOVE" | "BELOW"; notes?: string }) => {
      const r = await fetch(`${BASE}/api/alerts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error ?? "Failed to create alert");
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["price-alerts"] });
      toast.success("Alert created");
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

function useDeleteAlert() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      const r = await fetch(`${BASE}/api/alerts/${id}`, { method: "DELETE" });
      if (!r.ok) throw new Error("Failed to delete alert");
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["price-alerts"] });
      toast.success("Alert deleted");
    },
    onError: () => toast.error("Failed to delete alert"),
  });
}

function useDeactivateAlert() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      const r = await fetch(`${BASE}/api/alerts/${id}/deactivate`, { method: "PATCH" });
      if (!r.ok) throw new Error("Failed to deactivate alert");
      return r.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["price-alerts"] });
      toast.success("Alert deactivated");
    },
    onError: () => toast.error("Failed to deactivate alert"),
  });
}

function useEditAlert() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, targetPrice, condition }: { id: number; targetPrice: number; condition: "ABOVE" | "BELOW" }) => {
      const r = await fetch(`${BASE}/api/alerts/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetPrice, condition }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error ?? "Failed to update alert");
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["price-alerts"] });
      toast.success("Alert updated");
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

const NSE_SYMBOLS = [
  "TCS","INFY","HCLTECH","WIPRO","RELIANCE","HDFCBANK","ICICIBANK","SBIN","AXISBANK",
  "HINDUNILVR","ITC","MARUTI","TATAMOTORS","SUNPHARMA","TATASTEEL","JSWSTEEL",
  "BAJFINANCE","POWERGRID","LT","HAL","BEL","BHARTIARTL","TITAN","HDFCLIFE","ONGC",
];

export default function Alerts() {
  const { data, isLoading } = usePriceAlerts();
  const createAlert = useCreateAlert();
  const deleteAlert = useDeleteAlert();
  const deactivateAlert = useDeactivateAlert();
  const editAlert = useEditAlert();

  const [symbol, setSymbol] = useState("");
  const [targetPrice, setTargetPrice] = useState("");
  const [condition, setCondition] = useState<"ABOVE" | "BELOW">("ABOVE");
  const [notes, setNotes] = useState("");

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!symbol || !targetPrice) return;
    createAlert.mutate({
      symbol: symbol.toUpperCase(),
      targetPrice: parseFloat(targetPrice),
      condition,
      notes: notes || undefined,
    }, {
      onSuccess: () => {
        setSymbol(""); setTargetPrice(""); setNotes("");
      }
    });
  };

  const activeAlerts = data?.alerts.filter(a => a.active && !a.triggered) ?? [];
  const triggeredAlerts = data?.alerts.filter(a => a.triggered) ?? [];
  const inactiveAlerts = data?.alerts.filter(a => !a.active && !a.triggered) ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Price Alerts</h1>
        <p className="text-muted-foreground">Get notified when a stock hits your target price</p>
      </div>

      {/* Create Alert Form */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Plus className="h-4 w-4 text-primary" />
            Set New Alert
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="flex flex-wrap gap-3 items-end">
            <div className="flex flex-col gap-1.5 w-36">
              <label className="text-xs text-muted-foreground">Symbol</label>
              <Input
                list="symbols-list"
                placeholder="RELIANCE"
                value={symbol}
                onChange={e => setSymbol(e.target.value.toUpperCase())}
                className="h-9"
              />
              <datalist id="symbols-list">
                {NSE_SYMBOLS.map(s => <option key={s} value={s} />)}
              </datalist>
            </div>

            <div className="flex flex-col gap-1.5 w-40">
              <label className="text-xs text-muted-foreground">Target Price (₹)</label>
              <Input
                type="number"
                step="0.05"
                min="0.01"
                placeholder="2950.00"
                value={targetPrice}
                onChange={e => setTargetPrice(e.target.value)}
                className="h-9"
              />
            </div>

            <div className="flex flex-col gap-1.5 w-36">
              <label className="text-xs text-muted-foreground">Condition</label>
              <Select value={condition} onValueChange={v => setCondition(v as "ABOVE" | "BELOW")}>
                <SelectTrigger className="h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ABOVE">
                    <span className="flex items-center gap-1.5"><TrendingUp className="h-3.5 w-3.5 text-emerald-500" /> Crosses Above</span>
                  </SelectItem>
                  <SelectItem value="BELOW">
                    <span className="flex items-center gap-1.5"><TrendingDown className="h-3.5 w-3.5 text-rose-500" /> Falls Below</span>
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-1.5 flex-1 min-w-40">
              <label className="text-xs text-muted-foreground">Note (optional)</label>
              <Input
                placeholder="e.g. Breakout level"
                value={notes}
                onChange={e => setNotes(e.target.value)}
                className="h-9"
              />
            </div>

            <Button type="submit" disabled={createAlert.isPending || !symbol || !targetPrice} className="h-9">
              {createAlert.isPending ? "Setting…" : "Set Alert"}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Active Alerts */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Bell className="h-4 w-4 text-primary" />
            Active Alerts
            {activeAlerts.length > 0 && (
              <Badge variant="secondary">{activeAlerts.length}</Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-2">{[...Array(3)].map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
          ) : activeAlerts.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground text-sm">
              No active alerts. Set one above to get notified.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Symbol</TableHead>
                  <TableHead>Condition</TableHead>
                  <TableHead className="text-right">Target</TableHead>
                  <TableHead className="text-right">Current</TableHead>
                  <TableHead className="text-right">Distance</TableHead>
                  <TableHead>Note</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {activeAlerts.map(alert => (
                  <AlertRow
                    key={alert.id}
                    alert={alert}
                    onDelete={() => deleteAlert.mutate(alert.id)}
                    onDeactivate={() => deactivateAlert.mutate(alert.id)}
                    onEdit={(id, tp, cond) => editAlert.mutate({ id, targetPrice: tp, condition: cond })}
                    showDeactivate
                  />
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Triggered Alerts */}
      {triggeredAlerts.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <CheckCircle className="h-4 w-4 text-emerald-500" />
              Triggered
              <Badge variant="secondary">{triggeredAlerts.length}</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Symbol</TableHead>
                  <TableHead>Condition</TableHead>
                  <TableHead className="text-right">Target</TableHead>
                  <TableHead className="text-right">Hit at</TableHead>
                  <TableHead>When</TableHead>
                  <TableHead>Note</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {triggeredAlerts.map(alert => (
                  <AlertRow
                    key={alert.id}
                    alert={alert}
                    onDelete={() => deleteAlert.mutate(alert.id)}
                    triggered
                  />
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Inactive Alerts */}
      {inactiveAlerts.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <BellOff className="h-4 w-4 text-muted-foreground" />
              Inactive
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Symbol</TableHead>
                  <TableHead>Condition</TableHead>
                  <TableHead className="text-right">Target</TableHead>
                  <TableHead className="text-right">Current</TableHead>
                  <TableHead>Note</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {inactiveAlerts.map(alert => (
                  <AlertRow
                    key={alert.id}
                    alert={alert}
                    onDelete={() => deleteAlert.mutate(alert.id)}
                  />
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function AlertRow({
  alert,
  onDelete,
  onDeactivate,
  onEdit,
  showDeactivate = false,
  triggered = false,
}: {
  alert: PriceAlert;
  onDelete: () => void;
  onDeactivate?: () => void;
  onEdit?: (id: number, targetPrice: number, condition: "ABOVE" | "BELOW") => void;
  showDeactivate?: boolean;
  triggered?: boolean;
}) {
  const isAbove = alert.condition === "ABOVE";
  const dist = alert.distancePct;
  const [editOpen, setEditOpen] = useState(false);
  const [editPrice, setEditPrice] = useState(alert.targetPrice.toFixed(2));
  const [editCond, setEditCond] = useState<"ABOVE" | "BELOW">(alert.condition);

  return (
    <>
      <TableRow className={triggered ? "opacity-70" : ""}>
        <TableCell className="font-medium">
          <div>{alert.symbol}</div>
          <div className="text-xs text-muted-foreground">{alert.name}</div>
        </TableCell>
        <TableCell>
          <Badge
            variant="outline"
            className={`text-xs gap-1 ${isAbove ? "border-emerald-500/40 text-emerald-400" : "border-rose-500/40 text-rose-400"}`}
          >
            {isAbove ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
            {isAbove ? "Crosses Above" : "Falls Below"}
          </Badge>
        </TableCell>
        <TableCell className="text-right font-mono font-medium">
          ₹{alert.targetPrice.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
        </TableCell>
        <TableCell className="text-right font-mono text-muted-foreground">
          {triggered
            ? alert.triggeredPrice
              ? `₹${alert.triggeredPrice.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`
              : "—"
            : alert.currentPrice
            ? `₹${alert.currentPrice.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`
            : "—"}
        </TableCell>
        {!triggered && (
          <TableCell className="text-right">
            {dist != null ? (
              <span className={`text-xs font-medium ${Math.abs(dist) < 2 ? "text-amber-400" : dist > 0 ? "text-emerald-400" : "text-rose-400"}`}>
                {dist > 0 ? "+" : ""}{dist.toFixed(1)}%
              </span>
            ) : "—"}
          </TableCell>
        )}
        {triggered && (
          <TableCell className="text-xs text-muted-foreground">
            {alert.triggeredAt ? new Date(alert.triggeredAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" }) : "—"}
          </TableCell>
        )}
        <TableCell className="text-xs text-muted-foreground max-w-32 truncate">
          {alert.notes ?? "—"}
        </TableCell>
        <TableCell className="text-right">
          <div className="flex justify-end gap-1">
            {onEdit && !triggered && (
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-muted-foreground hover:text-primary"
                onClick={() => {
                  setEditPrice(alert.targetPrice.toFixed(2));
                  setEditCond(alert.condition);
                  setEditOpen(true);
                }}
                title="Edit alert"
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
            )}
            {showDeactivate && onDeactivate && (
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onDeactivate} title="Deactivate">
                <BellOff className="h-3.5 w-3.5" />
              </Button>
            )}
            <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive hover:text-destructive" onClick={onDelete} title="Delete">
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </TableCell>
      </TableRow>

      {/* Edit dialog */}
      {onEdit && (
        <Dialog open={editOpen} onOpenChange={setEditOpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Pencil className="h-4 w-4 text-primary" />
                Edit Alert — {alert.symbol}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-2">
              {alert.currentPrice && (
                <div className="flex items-center justify-between text-sm text-muted-foreground">
                  <span>Current price</span>
                  <span className="font-mono font-medium text-foreground">₹{alert.currentPrice.toFixed(2)}</span>
                </div>
              )}
              <div className="space-y-1.5">
                <label className="text-xs text-muted-foreground">Condition</label>
                <Select value={editCond} onValueChange={v => setEditCond(v as "ABOVE" | "BELOW")}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ABOVE">Price goes ABOVE</SelectItem>
                    <SelectItem value="BELOW">Price goes BELOW</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs text-muted-foreground">Target price (₹)</label>
                <Input
                  type="number"
                  value={editPrice}
                  onChange={e => setEditPrice(e.target.value)}
                  step="0.05"
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setEditOpen(false)}>Cancel</Button>
              <Button
                onClick={() => {
                  const p = parseFloat(editPrice);
                  if (!p || p <= 0) return;
                  onEdit(alert.id, p, editCond);
                  setEditOpen(false);
                }}
                disabled={!editPrice || parseFloat(editPrice) <= 0}
                className="gap-2"
              >
                <Pencil className="h-4 w-4" />
                Save Changes
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
