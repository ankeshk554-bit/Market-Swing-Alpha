import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import { Moon, Sun, Sparkles } from "lucide-react";

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const currentTheme = theme === "system" ? "dark" : theme ?? "dark";
  const nextTheme = currentTheme === "dark" ? "light" : currentTheme === "light" ? "amoled" : "dark";

  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={() => setTheme(nextTheme)}
      className="h-8 w-8"
      title={`Theme: ${currentTheme}`}
    >
      {currentTheme === "light" ? (
        <Sun className="h-[1.2rem] w-[1.2rem]" />
      ) : currentTheme === "amoled" ? (
        <Sparkles className="h-[1.2rem] w-[1.2rem]" />
      ) : (
        <Moon className="h-[1.2rem] w-[1.2rem]" />
      )}
      <span className="sr-only">Toggle theme</span>
    </Button>
  );
}
