import React from "react";
import { cn } from "@/lib/utils";
import { ArrowDown, ArrowUp } from "lucide-react";

interface PriceChangeProps {
  change: number;
  changePct: number;
  className?: string;
  showIcon?: boolean;
}

export function PriceChange({ change, changePct, className, showIcon = true }: PriceChangeProps) {
  const isPositive = change >= 0;
  const isNegative = change < 0;
  
  return (
    <div className={cn("flex items-center font-mono", isPositive ? "text-green-500" : isNegative ? "text-red-500" : "text-muted-foreground", className)}>
      {showIcon && isPositive && <ArrowUp className="mr-1 h-3 w-3" />}
      {showIcon && isNegative && <ArrowDown className="mr-1 h-3 w-3" />}
      <span>{isPositive ? "+" : ""}{change.toFixed(2)} ({isPositive ? "+" : ""}{changePct.toFixed(2)}%)</span>
    </div>
  );
}
