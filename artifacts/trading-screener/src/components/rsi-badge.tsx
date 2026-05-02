import React from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface RsiBadgeProps {
  value?: number | null;
  className?: string;
}

export function RsiBadge({ value, className }: RsiBadgeProps) {
  if (value == null) return <span className="text-muted-foreground">-</span>;
  
  let colorClass = "bg-muted text-muted-foreground";
  if (value < 30) {
    colorClass = "bg-green-500/10 text-green-500 border-green-500/20";
  } else if (value > 70) {
    colorClass = "bg-red-500/10 text-red-500 border-red-500/20";
  }

  return (
    <Badge variant="outline" className={cn("font-mono", colorClass, className)}>
      {value.toFixed(2)}
    </Badge>
  );
}
