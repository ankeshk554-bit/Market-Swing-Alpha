import React, { useState } from "react";
import { Link, useLocation } from "wouter";
import { Sidebar } from "./sidebar";
import { MarketStatusBar } from "./market-status-bar";
import { useMarketNotifications } from "@/hooks/use-market-notifications";
import { ThemeToggle } from "./theme-toggle";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import {
  Activity, BarChart2, Filter, List, Star, Bell,
  FlaskConical, Wallet, Trophy, Newspaper, BookOpen,
  LayoutDashboard, ClipboardList, Settings2, Zap,
  LayoutTemplate, Layers, Menu, X,
} from "lucide-react";

interface LayoutProps {
  children: React.ReactNode;
}

const NAV_LINKS = [
  { href: "/", label: "Dashboard", icon: Activity },
  { href: "/signals", label: "Signals", icon: Star },
  { href: "/screener", label: "Screener", icon: Filter },
  { href: "/stocks", label: "Stocks", icon: List },
  { href: "/heatmap", label: "Heat Map", icon: LayoutTemplate },
  { href: "/options", label: "Options Chain", icon: Layers },
  { href: "/watchlist", label: "Watchlist", icon: BarChart2 },
  { href: "/positions", label: "Live Positions", icon: LayoutDashboard },
  { href: "/orders", label: "Order Book", icon: ClipboardList },
  { href: "/journal", label: "Trade Journal", icon: BookOpen },
  { href: "/alerts", label: "Price Alerts", icon: Bell },
  { href: "/backtest", label: "Backtesting", icon: FlaskConical },
  { href: "/portfolio", label: "Virtual Portfolio", icon: Wallet },
  { href: "/leaderboard", label: "Leaderboard", icon: Trophy },
  { href: "/news", label: "News & Sentiment", icon: Newspaper },
  { href: "/autotrade", label: "Auto Trade", icon: Zap },
  { href: "/settings", label: "Settings", icon: Settings2 },
];

function MobileNav() {
  const [location] = useLocation();
  const [open, setOpen] = useState(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          className="flex items-center justify-center h-9 w-9 rounded-md hover:bg-accent transition-colors"
          aria-label="Open navigation"
        >
          <Menu className="h-5 w-5" />
        </button>
      </SheetTrigger>
      <SheetContent side="left" className="w-72 p-0 flex flex-col">
        <div className="flex h-14 items-center px-4 border-b gap-2">
          <Activity className="h-5 w-5 text-primary" />
          <span className="font-bold text-lg text-primary">India Swing Trader</span>
          <button
            onClick={() => setOpen(false)}
            className="ml-auto flex items-center justify-center h-8 w-8 rounded-md hover:bg-accent transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <nav className="flex-1 overflow-y-auto py-2">
          <div className="grid gap-0.5 px-2">
            {NAV_LINKS.map((link) => {
              const isActive = location === link.href || (link.href !== "/" && location.startsWith(link.href));
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  onClick={() => setOpen(false)}
                  className={`flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground ${
                    isActive ? "bg-accent text-accent-foreground" : "text-foreground/70"
                  }`}
                >
                  <link.icon className="h-4 w-4 shrink-0" />
                  {link.label}
                </Link>
              );
            })}
          </div>
        </nav>
        <div className="border-t p-4 flex items-center justify-between">
          <span className="text-xs text-muted-foreground">Theme</span>
          <ThemeToggle />
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function Layout({ children }: LayoutProps) {
  const { marketStatus, notifPermission, requestPermission } = useMarketNotifications();

  return (
    <div className="flex min-h-dvh bg-background">
      <Sidebar className="w-64 hidden md:flex shrink-0" />
      <div className="flex-1 flex flex-col min-h-dvh">
        {/* Mobile header — only visible below md breakpoint */}
        <header className="md:hidden flex h-14 items-center px-4 border-b bg-card gap-3 shrink-0">
          <MobileNav />
          <div className="flex items-center gap-2 font-bold text-primary">
            <Activity className="h-4 w-4" />
            <span>India Swing Trader</span>
          </div>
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
