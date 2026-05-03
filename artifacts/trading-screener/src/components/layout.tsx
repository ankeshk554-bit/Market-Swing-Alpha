import React from "react";
import { Sidebar } from "./sidebar";
import { MarketStatusBar } from "./market-status-bar";
import { useMarketNotifications } from "@/hooks/use-market-notifications";

interface LayoutProps {
  children: React.ReactNode;
}

export function Layout({ children }: LayoutProps) {
  const { marketStatus, notifPermission, requestPermission } = useMarketNotifications();

  return (
    <div className="flex min-h-dvh overflow-hidden bg-background">
      <Sidebar className="w-64 hidden md:flex shrink-0" />
      <div className="flex-1 flex flex-col min-h-dvh overflow-hidden">
        <header className="md:hidden flex h-14 items-center px-4 border-b bg-card">
          <div className="font-bold text-primary">IST</div>
        </header>
        <MarketStatusBar
          marketStatus={marketStatus}
          notifPermission={notifPermission}
          onRequestPermission={requestPermission}
        />
        <main className="flex-1 min-h-0 overflow-y-auto p-4 md:p-6 lg:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}
