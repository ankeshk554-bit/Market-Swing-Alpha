import React from "react";
import { Sidebar } from "./sidebar";

interface LayoutProps {
  children: React.ReactNode;
}

export function Layout({ children }: LayoutProps) {
  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <Sidebar className="w-64 hidden md:flex shrink-0" />
      <div className="flex-1 flex flex-col h-full overflow-hidden">
        <header className="md:hidden flex h-14 items-center px-4 border-b bg-card">
          <div className="font-bold text-primary">IST</div>
        </header>
        <main className="flex-1 overflow-y-auto p-4 md:p-6 lg:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}
