import React from "react";
import { Bell, BellOff, RefreshCw, Clock } from "lucide-react";
import type { MarketStatus } from "@/hooks/use-market-notifications";

interface MarketStatusBarProps {
  marketStatus: MarketStatus | null;
  notifPermission: NotificationPermission;
  onRequestPermission: () => void;
}

function formatLastRefresh(iso: string | null): string {
  if (!iso) return "Not yet";
  const d = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.floor(diffMin / 60);
  return `${diffH}h ${diffMin % 60}m ago`;
}

export function MarketStatusBar({ marketStatus, notifPermission, onRequestPermission }: MarketStatusBarProps) {
  return (
    <div className="h-8 px-4 flex items-center gap-4 border-b bg-card/50 text-xs text-muted-foreground shrink-0">
      {/* Market open/close pill */}
      <div className="flex items-center gap-1.5">
        <span
          className={`inline-block h-2 w-2 rounded-full ${
            marketStatus?.isOpen ? "bg-emerald-500 animate-pulse" : "bg-rose-500"
          }`}
        />
        <span className={marketStatus?.isOpen ? "text-emerald-400 font-medium" : "text-rose-400 font-medium"}>
          {marketStatus?.isOpen ? "Market Open" : "Market Closed"}
        </span>
      </div>

      {/* Divider */}
      <span className="text-muted-foreground/40">|</span>

      {/* IST time */}
      <div className="flex items-center gap-1">
        <Clock className="h-3 w-3" />
        <span>{marketStatus?.istTime ?? "--:-- IST"}</span>
      </div>

      {/* Next event */}
      {marketStatus?.nextEvent && (
        <>
          <span className="text-muted-foreground/40">|</span>
          <span>{marketStatus.nextEvent}</span>
        </>
      )}

      {/* Last refresh */}
      <span className="text-muted-foreground/40">|</span>
      <div className="flex items-center gap-1">
        <RefreshCw className="h-3 w-3" />
        <span>Refreshed {formatLastRefresh(marketStatus?.lastRefreshAt ?? null)}</span>
      </div>

      {/* Spacer */}
      <div className="flex-1" />

      {/* Notification toggle */}
      {notifPermission !== "granted" ? (
        <button
          onClick={onRequestPermission}
          className="flex items-center gap-1 text-muted-foreground hover:text-foreground transition-colors"
          title="Enable desktop notifications"
        >
          <BellOff className="h-3 w-3" />
          <span>Enable alerts</span>
        </button>
      ) : (
        <div className="flex items-center gap-1 text-emerald-400">
          <Bell className="h-3 w-3" />
          <span>Alerts on</span>
        </div>
      )}
    </div>
  );
}
