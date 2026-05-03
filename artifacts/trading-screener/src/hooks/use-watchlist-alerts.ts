import { useState, useEffect, useRef, useCallback } from "react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export interface WatchlistAlert {
  symbol: string;
  name: string;
  currentPrice: number;
  vwap: number;
  distancePct: number;
  score: number;
  isPullback: boolean;
  mtfAlignment: string;
  alertType: "PULLBACK" | "VWAP_CROSS" | "BREAKOUT";
  regime: string;
  title: string;
  body: string;
  timestamp: string;
}

interface UseWatchlistAlertsOptions {
  enabled: boolean;
}

export function useWatchlistAlerts({ enabled }: UseWatchlistAlertsOptions) {
  const [alerts, setAlerts]           = useState<WatchlistAlert[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const esRef = useRef<EventSource | null>(null);

  const fireNotification = useCallback((alert: WatchlistAlert) => {
    if (typeof Notification === "undefined") return;
    if (Notification.permission !== "granted") return;
    try {
      new Notification(alert.title, {
        body: alert.body,
        icon: "/favicon.ico",
        tag:  `watchlist-${alert.symbol}`,
        requireInteraction: false,
      });
    } catch {
      // some browsers restrict Notification in iframes — silently ignore
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;

    // Don't open a second stream if one is already open
    if (esRef.current) return;

    const es = new EventSource(`${BASE}/api/notifications/stream`);
    esRef.current = es;

    const handler = (ev: MessageEvent) => {
      try {
        const alert = JSON.parse(ev.data) as WatchlistAlert;
        setAlerts(prev => [alert, ...prev].slice(0, 50));
        setUnreadCount(n => n + 1);
        fireNotification(alert);
      } catch {
        // malformed payload — skip
      }
    };

    es.addEventListener("watchlist_alert", handler);

    es.onerror = () => {
      // SSE auto-reconnects; nothing to do
    };

    return () => {
      es.removeEventListener("watchlist_alert", handler);
      es.close();
      esRef.current = null;
    };
  }, [enabled, fireNotification]);

  const clearUnread = useCallback(() => setUnreadCount(0), []);
  const clearAll    = useCallback(() => { setAlerts([]); setUnreadCount(0); }, []);

  return { alerts, unreadCount, clearUnread, clearAll };
}
