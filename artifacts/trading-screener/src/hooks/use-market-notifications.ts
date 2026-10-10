import { useEffect, useRef, useState, useCallback } from "react";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";

export interface MarketStatus {
  isOpen: boolean;
  nextEvent: string;
  istTime: string;
  lastRefreshAt: string | null;
}

export interface NewSignal {
  symbol: string;
  name: string;
  setupName: string;
  signalType: string;
  winRate: number | null;
}

export interface AutoTradeTriggerEvent {
  ruleName: string;
  symbol: string;
  action: "BUY" | "SELL" | "ALERT_ONLY";
  status: string;
  orderId: string | null;
  error: string | null;
  quantity: number;
  isDryRun: boolean;
  reason: string;
  timestamp: string;
}

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

interface LiveQuoteTick {
  symbol: string;
  lp: number;
  h: number | null;
  l: number | null;
  o: number | null;
  c: number | null;
  v: number | null;
  pc: number | null;
  ch: number | null;
  chp: number | null;
  ts: number;
}

function applyLiveQuote(value: unknown, quote: LiveQuoteTick): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => applyLiveQuote(item, quote));
  }
  if (!value || typeof value !== "object") return value;

  const record = value as Record<string, unknown>;
  const updated: Record<string, unknown> = { ...record };
  const matches = typeof record.symbol === "string" &&
    record.symbol.toUpperCase() === quote.symbol.toUpperCase();

  if (matches) {
    if ("currentPrice" in record) updated.currentPrice = quote.lp;
    if ("value" in record) updated.value = quote.lp;
    if ("price" in record) updated.price = quote.lp;
    if ("lp" in record) updated.lp = quote.lp;
    if ("ltp" in record) updated.ltp = quote.lp;
    if ("change" in record && quote.ch !== null) updated.change = quote.ch;
    if ("changePct" in record && quote.chp !== null) updated.changePct = quote.chp;
    if ("changePercent" in record && quote.chp !== null) updated.changePercent = quote.chp;
    if ("volume" in record && quote.v !== null) updated.volume = quote.v;
    if ("v" in record && quote.v !== null) updated.v = quote.v;
    if ("high" in record && quote.h !== null) updated.high = quote.h;
    if ("low" in record && quote.l !== null) updated.low = quote.l;
    if ("h" in record && quote.h !== null) updated.h = quote.h;
    if ("l" in record && quote.l !== null) updated.l = quote.l;
    if ("open" in record && quote.o !== null) updated.open = quote.o;
    if ("o" in record && quote.o !== null) updated.o = quote.o;
    if ("previousClose" in record && quote.pc !== null) updated.previousClose = quote.pc;
    if ("source" in record) updated.source = "FYERS";
    if ("asOf" in record) updated.asOf = new Date(quote.ts).toISOString();
  }

  for (const [key, child] of Object.entries(updated)) {
    if (child && typeof child === "object") {
      updated[key] = applyLiveQuote(child, quote);
    }
  }
  return updated;
}

export function useMarketNotifications() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const esRef = useRef<EventSource | null>(null);
  const [marketStatus, setMarketStatus] = useState<MarketStatus | null>(null);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission>(
    typeof Notification !== "undefined" ? Notification.permission : "default"
  );

  const requestPermission = useCallback(async () => {
    if (typeof Notification === "undefined") return;
    const perm = await Notification.requestPermission();
    setNotifPermission(perm);
  }, []);

  const sendBrowserNotif = useCallback(
    (title: string, body: string, tag?: string) => {
      if (notifPermission !== "granted") return;
      try {
        new Notification(title, { body, tag, icon: "/favicon.ico" });
      } catch {
        // notifications not supported silently
      }
    },
    [notifPermission]
  );

  useEffect(() => {
    const url = `${BASE}/api/notifications/stream`;
    const es = new EventSource(url);
    esRef.current = es;

    es.addEventListener("init", (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as MarketStatus;
        setMarketStatus(data);
      } catch { /* ignore */ }
    });

    es.addEventListener("heartbeat", (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as MarketStatus;
        setMarketStatus(data);
      } catch { /* ignore */ }
    });

    es.addEventListener("market_open", () => {
      setMarketStatus(prev => prev ? { ...prev, isOpen: true } : prev);
      toast({
        title: "🟢 Market Open",
        description: "NSE is now live — 9:15 IST. Signals are refreshing.",
        duration: 6000,
      });
      sendBrowserNotif("India Swing Trader", "NSE market opened. Scanning for setups...", "market_open");
    });

    es.addEventListener("market_close", () => {
      setMarketStatus(prev => prev ? { ...prev, isOpen: false } : prev);
      toast({
        title: "🔴 Market Closed",
        description: "NSE closed at 15:30 IST. Final signals saved.",
        duration: 6000,
      });
      sendBrowserNotif("India Swing Trader", "NSE market closed at 15:30 IST.", "market_close");
    });

    es.addEventListener("refresh_complete", (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as {
          refreshedCount: number;
          newSignalCount: number;
          newSignals: NewSignal[];
          timestamp: string;
        };
        setMarketStatus(prev => prev ? { ...prev, lastRefreshAt: data.timestamp } : prev);

        // Invalidate all signal/stock queries so UI auto-updates
        queryClient.invalidateQueries({ queryKey: ["/api/signals"] });
        queryClient.invalidateQueries({ queryKey: ["/api/stocks"] });
        queryClient.invalidateQueries({ queryKey: ["/api/market/overview"] });

        if (data.newSignalCount > 0) {
          toast({
            title: `${data.newSignalCount} New Signal${data.newSignalCount > 1 ? "s" : ""} Found`,
            description: data.newSignals
              .slice(0, 3)
              .map(s => `${s.symbol} — ${s.setupName}`)
              .join(", "),
            duration: 8000,
          });
        }
      } catch { /* ignore */ }
    });

    es.addEventListener("quote_refresh", (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as { provider?: string; quotes?: LiveQuoteTick[] };
        if (data.provider === "fyers" && data.quotes?.length) {
          // Apply tick data directly to cached API responses instead of polling
          // every endpoint for every WebSocket batch.
          for (const query of queryClient.getQueryCache().getAll()) {
            if (query.state.data === undefined) continue;
            queryClient.setQueryData(query.queryKey, (current: unknown) =>
              data.quotes!.reduce((next, quote) => applyLiveQuote(next, quote), current)
            );
          }
          return;
        }
      } catch { /* legacy quote-refresh events below still refresh from API */ }

      // Older scheduled quote-refresh events carry no quote values.
      queryClient.invalidateQueries({ queryKey: ["/api/stocks"] });
      queryClient.invalidateQueries({ queryKey: ["/api/signals"] });
      queryClient.invalidateQueries({ queryKey: ["/api/market/overview"] });
      queryClient.invalidateQueries({ queryKey: ["/api/watchlist"] });
    });

    es.addEventListener("signal", (e: MessageEvent) => {
      try {
        const sig = JSON.parse(e.data) as NewSignal;
        const dir = sig.signalType === "BULLISH" ? "📈" : "📉";
        const wr = sig.winRate ? ` (${sig.winRate}% WR)` : "";
        sendBrowserNotif(
          `${dir} ${sig.symbol} — ${sig.setupName}${wr}`,
          `${sig.name} triggered a ${sig.signalType.toLowerCase()} swing setup.`,
          `signal_${sig.symbol}`
        );
      } catch { /* ignore */ }
    });

    es.addEventListener("autotrade_trigger", (e: MessageEvent) => {
      try {
        const ev = JSON.parse(e.data) as AutoTradeTriggerEvent;

        const actionIcon = ev.action === "BUY" ? "🟢" : ev.action === "SELL" ? "🔴" : "🔔";
        const statusLabel =
          ev.status === "ORDER_PLACED" ? "Order placed" :
          ev.status === "ALERT_SENT"   ? "Alert triggered" :
          ev.status === "FAILED"       ? "Failed" : ev.status;

        const title = `${actionIcon} AutoTrade: ${ev.symbol} ${ev.isDryRun ? "(Alert)" : ev.action}`;
        const body = ev.status === "FAILED"
          ? `Rule "${ev.ruleName}" failed: ${ev.error}`
          : `Rule "${ev.ruleName}" — ${statusLabel}${ev.orderId ? ` #${ev.orderId}` : ""}${ev.quantity ? ` · ${ev.quantity} shares` : ""}`;

        // Desktop push notification
        sendBrowserNotif(title, body, `autotrade_${ev.symbol}_${ev.timestamp}`);

        // Invalidate relevant queries so UI auto-refreshes
        queryClient.invalidateQueries({ queryKey: ["autotrade-logs"] });
        queryClient.invalidateQueries({ queryKey: ["autotrade-rules"] });
        queryClient.invalidateQueries({ queryKey: ["autotrade-scheduler-status"] });
      } catch { /* ignore */ }
    });

    es.onerror = () => {
      // EventSource auto-reconnects; just log silently
    };

    return () => {
      es.close();
      esRef.current = null;
    };
  }, [toast, queryClient, sendBrowserNotif]);

  return { marketStatus, notifPermission, requestPermission };
}
