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

    es.addEventListener("quote_refresh", () => {
      // FYERS batches incoming WebSocket ticks into this event so market views
      // stay current without each page maintaining a separate poll timer.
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
