import React, { useState, useEffect, useCallback } from "react";
import { Bell, BellOff, RefreshCw, Clock, Wifi, WifiOff, RotateCcw, Loader2 } from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { MarketStatus } from "@/hooks/use-market-notifications";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const RECONNECT_SECS = 5 * 60; // 5 min auto-reconnect

interface MarketStatusBarProps {
  marketStatus: MarketStatus | null;
  notifPermission: NotificationPermission;
  onRequestPermission: () => void;
}

function formatLastRefresh(iso: string | null): string {
  if (!iso) return "Not yet";
  const d = new Date(iso);
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  return `${Math.floor(diffMin / 60)}h ${diffMin % 60}m ago`;
}

function formatCountdown(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

interface LiveStatus {
  configured: boolean;
  connected: boolean;
  userId: string | null;
  error: string | null;
  fyers?: {
    configured: boolean;
    authorized: boolean;
    connected: boolean;
    wsReady: boolean;
    error: string | null;
  };
}

export function MarketStatusBar({ marketStatus, notifPermission, onRequestPermission }: MarketStatusBarProps) {
  const qc = useQueryClient();
  const [countdown, setCountdown] = useState(RECONNECT_SECS);

  const { data: liveStatus } = useQuery<LiveStatus>({
    queryKey: ["shoonya-status"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/live/status`);
      return r.json();
    },
    refetchInterval: 30_000,
    staleTime: 15_000,
  });

  const reconnect = useMutation({
    mutationFn: async () => {
      const r = await fetch(`${BASE}/api/live/connect`, { method: "POST" });
      return r.json();
    },
    onSuccess: (data) => {
      if (data.ok) {
        toast.success("Shoonya reconnected successfully");
        setCountdown(RECONNECT_SECS);
      } else {
        toast.error(`Reconnect failed: ${data.error ?? "unknown error"}`);
      }
      qc.invalidateQueries({ queryKey: ["shoonya-status"] });
    },
    onError: () => toast.error("Network error during reconnect"),
  });

  // Auto-reconnect countdown when disconnected
  useEffect(() => {
    if (liveStatus?.connected) { setCountdown(RECONNECT_SECS); return; }
    if (!liveStatus || !liveStatus.configured || liveStatus.error === "credentials_missing") return;
    if (reconnect.isPending) return;

    const interval = setInterval(() => {
      setCountdown(prev => {
        if (prev <= 1) {
          reconnect.mutate();
          return RECONNECT_SECS;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [liveStatus?.connected, liveStatus?.error, reconnect.isPending]);

  const shoonyaConnected = liveStatus?.connected ?? false;
  const fyersConnected = Boolean(liveStatus?.fyers?.connected && liveStatus.fyers.wsReady);
  const fyersAuthorized = Boolean(liveStatus?.fyers?.authorized);
  const fyersExpired = liveStatus?.fyers?.error === "token_expired";

  return (
    <div className="h-8 px-4 flex items-center gap-3 border-b bg-card/50 text-xs text-muted-foreground shrink-0 overflow-x-auto">
      {/* Market open/close */}
      <div className="flex items-center gap-1.5 shrink-0">
        <span className={`inline-block h-2 w-2 rounded-full ${marketStatus?.isOpen ? "bg-emerald-500 animate-pulse" : "bg-rose-500"}`} />
        <span className={marketStatus?.isOpen ? "text-emerald-400 font-medium" : "text-rose-400 font-medium"}>
          {marketStatus?.isOpen ? "Market Open" : "Market Closed"}
        </span>
      </div>

      <span className="text-muted-foreground/40 shrink-0">|</span>

      {/* IST time */}
      <div className="flex items-center gap-1 shrink-0">
        <Clock className="h-3 w-3" />
        <span>{marketStatus?.istTime ?? "--:-- IST"}</span>
      </div>

      {/* Next event */}
      {marketStatus?.nextEvent && (
        <>
          <span className="text-muted-foreground/40 shrink-0">|</span>
          <span className="shrink-0">{marketStatus.nextEvent}</span>
        </>
      )}

      {/* Last refresh */}
      <span className="text-muted-foreground/40 shrink-0">|</span>
      <div className="flex items-center gap-1 shrink-0">
        <RefreshCw className="h-3 w-3" />
        <span>Refreshed {formatLastRefresh(marketStatus?.lastRefreshAt ?? null)}</span>
      </div>

      {/* Spacer */}
      <div className="flex-1" />

      {/* ── Market-data provider and order broker status ──────────────── */}
      {liveStatus !== undefined && (
        <div className="flex items-center gap-1.5 shrink-0">
          {fyersConnected ? (
            <>
              <Wifi className="h-3 w-3 text-emerald-400" />
              <span className="text-emerald-400 font-medium">FYERS live data</span>
            </>
          ) : fyersExpired ? (
            <>
              <WifiOff className="h-3 w-3 text-amber-400" />
              <span className="text-amber-400">FYERS session expired</span>
              <a
                href={`${BASE}/settings`}
                className="ml-0.5 px-1.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/35 text-amber-300 border border-amber-500/30 transition-colors"
              >
                Reconnect
              </a>
            </>
          ) : fyersAuthorized ? (
            <>
              <WifiOff className="h-3 w-3 text-amber-400" />
              <span className="text-amber-400">FYERS reconnecting</span>
            </>
          ) : shoonyaConnected ? (
            <>
              <Wifi className="h-3 w-3 text-emerald-400" />
              <span className="text-emerald-400 font-medium">
                Shoonya live{liveStatus.userId ? ` · ${liveStatus.userId}` : ""}
              </span>
            </>
          ) : (
            <>
              <WifiOff className="h-3 w-3 text-amber-400" />
              <span className="text-amber-400">Market data offline</span>
            </>
          )}
          {!shoonyaConnected && (
            <>
              <span className="text-muted-foreground/40 mx-0.5">|</span>
              <span className="text-muted-foreground">
                {liveStatus.configured ? "Shoonya orders offline" : "Shoonya orders not configured"}
              </span>
              {liveStatus.configured && liveStatus.error !== "credentials_missing" && (
                <>
                  <button
                    onClick={() => { reconnect.mutate(); setCountdown(RECONNECT_SECS); }}
                    disabled={reconnect.isPending}
                    className="flex items-center gap-0.5 ml-0.5 px-1.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/35 text-amber-300 border border-amber-500/30 transition-colors disabled:opacity-50"
                    title="Reconnect Shoonya orders"
                  >
                    {reconnect.isPending
                      ? <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      : <RotateCcw className="h-2.5 w-2.5" />
                    }
                    <span className="font-medium">Re-login</span>
                  </button>
                  {!reconnect.isPending && (
                    <span className="text-muted-foreground/60 font-mono text-[10px]" title="Auto-retry countdown">
                      {formatCountdown(countdown)}
                    </span>
                  )}
                </>
              )}
            </>
          )}
        </div>
      )}

      <span className="text-muted-foreground/40 shrink-0">|</span>

      {/* Notification toggle */}
      {notifPermission !== "granted" ? (
        <button
          onClick={onRequestPermission}
          className="flex items-center gap-1 text-muted-foreground hover:text-foreground transition-colors shrink-0"
          title="Enable desktop notifications"
        >
          <BellOff className="h-3 w-3" />
          <span>Enable alerts</span>
        </button>
      ) : (
        <div className="flex items-center gap-1 text-emerald-400 shrink-0">
          <Bell className="h-3 w-3" />
          <span>Alerts on</span>
        </div>
      )}
    </div>
  );
}
