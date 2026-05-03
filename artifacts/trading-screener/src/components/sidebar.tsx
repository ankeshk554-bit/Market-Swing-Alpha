import React from "react";
import { Link, useLocation } from "wouter";
import { ThemeToggle } from "./theme-toggle";
import { UniversalSearch } from "./universal-search";
import {
  Activity, BarChart2, Filter, List, Star, Bell,
  FlaskConical, Wallet, Trophy, Newspaper, BookOpen, LayoutDashboard, ClipboardList, Settings2, Zap, LayoutTemplate, Layers,
} from "lucide-react";

interface SidebarProps {
  className?: string;
}

export function Sidebar({ className }: SidebarProps) {
  const [location] = useLocation();

  const links = [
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

  return (
    <div className={`flex h-dvh sticky top-0 flex-col border-r bg-sidebar text-sidebar-foreground ${className || ""}`}>
      <div className="flex h-14 items-center px-4 border-b">
        <div className="flex items-center gap-2 font-bold text-lg text-primary">
          <Activity className="h-5 w-5" />
          <span>India Swing Trader</span>
        </div>
      </div>

      {/* Universal search */}
      <div className="px-3 py-2.5 border-b">
        <UniversalSearch />
      </div>

      <div className="flex-1 overflow-auto py-2">
        <nav className="grid gap-0.5 px-2">
          {links.map((link) => {
            const isActive = location === link.href || (link.href !== "/" && location.startsWith(link.href));
            return (
              <Link
                key={link.href}
                href={link.href}
                className={`flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground ${
                  isActive ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-sidebar-foreground/70"
                }`}
              >
                <link.icon className="h-4 w-4" />
                {link.label}
              </Link>
            );
          })}
        </nav>
      </div>
      <div className="border-t p-4 flex items-center justify-between">
        <span className="text-xs text-muted-foreground">Theme</span>
        <ThemeToggle />
      </div>
    </div>
  );
}
