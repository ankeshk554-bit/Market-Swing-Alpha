import React from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface SignalStrengthBadgeProps {
  strength: string;
  className?: string;
}

export function SignalStrengthBadge({ strength, className }: SignalStrengthBadgeProps) {
  let colorClass = "bg-muted text-muted-foreground";
  
  switch (strength.toUpperCase()) {
    case "STRONG":
      colorClass = "bg-green-500/20 text-green-500 border-green-500/30";
      break;
    case "MODERATE":
      colorClass = "bg-yellow-500/20 text-yellow-500 border-yellow-500/30";
      break;
    case "WEAK":
      colorClass = "bg-gray-500/20 text-gray-500 border-gray-500/30";
      break;
  }

  return (
    <Badge variant="outline" className={cn("font-bold tracking-wider", colorClass, className)}>
      {strength}
    </Badge>
  );
}
