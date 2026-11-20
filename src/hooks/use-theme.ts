import { useCallback, useEffect, useState } from "react";

export type Theme = "light" | "dark" | "system";

const STORAGE_KEY = "steward-theme";
const LIGHT_BG = "#f7f6f1";
const DARK_BG = "#171a15";

function systemDark(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

function readPreference(): Theme {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "light" || stored === "dark" || stored === "system") {
      return stored;
    }
  } catch {
    /* localStorage unavailable — fall through to system */
  }
  return "system";
}

function applyTheme(resolved: "light" | "dark") {
  document.documentElement.classList.toggle("dark", resolved === "dark");
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", resolved === "dark" ? DARK_BG : LIGHT_BG);
  }
}

/**
 * Light / dark theme with persistence. Defaults to the OS preference on first
 * visit; once the user picks a side it is remembered in localStorage. Toggles
 * the `.dark` class on <html> — the mechanism the whole app's theme and the
 * themed logo react to.
 */
export function useTheme() {
  const [preference, setPreference] = useState<Theme>(readPreference);
  const [resolved, setResolved] = useState<"light" | "dark">(() => {
    const initial = readPreference();
    return initial === "system" ? (systemDark() ? "dark" : "light") : initial;
  });

  useEffect(() => {
    applyTheme(resolved);
  }, [resolved]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, preference);
    } catch {
      /* non-persistent context — theme still applies for this session */
    }
  }, [preference]);

  // While in "system" mode, follow OS theme changes live.
  useEffect(() => {
    if (preference !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent) =>
      setResolved(event.matches ? "dark" : "light");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [preference]);

  const setTheme = useCallback((next: Theme) => {
    setPreference(next);
    setResolved(
      next === "system" ? (systemDark() ? "dark" : "light") : next,
    );
  }, []);

  const toggle = useCallback(() => {
    setTheme(resolved === "dark" ? "light" : "dark");
  }, [resolved, setTheme]);

  return { preference, resolved, setTheme, toggle };
}
