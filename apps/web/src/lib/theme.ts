import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";

const KEY = "br-theme";

/**
 * Runs in <head> before first paint. Light is the default; a saved choice
 * wins. Applied as a class on <html>, which React never renders, so there is
 * no flash and no hydration mismatch.
 */
export const THEME_SCRIPT = `(function(){try{if(localStorage.getItem(${JSON.stringify(KEY)})==="dark")document.documentElement.classList.add("dark");}catch(e){}})();`;

const listeners = new Set<() => void>();

function current(): Theme {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

export function setTheme(theme: Theme) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // Private mode: the choice lasts for this page only.
  }
  for (const l of listeners) l();
}

/** "light" during server rendering and hydration, then the real theme. */
export function useTheme(): Theme {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    current,
    () => "light",
  );
}
