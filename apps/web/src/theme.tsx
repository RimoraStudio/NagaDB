import { Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";

export type Theme = "dark" | "light";

const getSnapshot = (): Theme =>
  document.documentElement.classList.contains("dark") ? "dark" : "light";

const subscribe = (cb: () => void) => {
  const obs = new MutationObserver(cb);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => obs.disconnect();
};

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, getSnapshot);
  const toggle = () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    document.documentElement.classList.toggle("dark", next === "dark");
    localStorage.setItem("ndb_theme", next);
  };
  return { theme, toggle };
}

export function ThemeToggle({ className, iconOnly }: { className?: string; iconOnly?: boolean }) {
  const { theme, toggle } = useTheme();
  return (
    <button
      onClick={toggle}
      aria-label="Toggle theme"
      title={theme === "dark" ? "Light mode" : "Dark mode"}
      className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-[12px] text-muted transition-colors hover:bg-surface2 hover:text-text ${className ?? ""}`}
    >
      {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
      {!iconOnly && (theme === "dark" ? "Light mode" : "Dark mode")}
    </button>
  );
}
