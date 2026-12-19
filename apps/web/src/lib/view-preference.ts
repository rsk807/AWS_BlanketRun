/**
 * Which of the two experiences the person used last: the operations
 * dashboard or the full-screen 3D village. Stored as versioned JSON so a
 * future format can be told apart, and anything unexpected is ignored.
 *
 * The preference only decides where a fresh load of "/" lands. It never
 * overrides a deep link, and the village shows a 2D fallback on devices
 * without WebGL, so nobody is trapped in 3D.
 */
export type AppView = "dashboard" | "village";

export const VIEW_KEY = "br-view";
const LAST_DASHBOARD_KEY = "br-last-dashboard";

export function parseViewPreference(raw: string | null): AppView | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const { v, view } = value as { v?: unknown; view?: unknown };
    if (v !== 1) return null;
    return view === "dashboard" || view === "village" ? view : null;
  } catch {
    return null;
  }
}

export function serializeViewPreference(view: AppView) {
  return JSON.stringify({ v: 1, view });
}

export function saveViewPreference(view: AppView) {
  try {
    localStorage.setItem(VIEW_KEY, serializeViewPreference(view));
  } catch {
    // Storage blocked: the choice lasts for this page only.
  }
}

/** The dashboard page to go back to from the village (this tab only). */
export function rememberDashboardPath(path: string) {
  try {
    sessionStorage.setItem(LAST_DASHBOARD_KEY, path);
  } catch {
    // Not critical.
  }
}

export function lastDashboardPath(): string {
  try {
    const p = sessionStorage.getItem(LAST_DASHBOARD_KEY);
    return p && p.startsWith("/") && !p.startsWith("//") && p !== "/village" ? p : "/";
  } catch {
    return "/";
  }
}

/**
 * Where a fresh load of `pathname` should go, or null to stay. Self-contained
 * (no calls to other functions) because its source is inlined into <head>.
 */
export function viewRedirect(pathname: string, raw: string | null): string | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path !== "/" || !raw) return null;
  try {
    const pref = JSON.parse(raw) as { v?: unknown; view?: unknown } | null;
    return pref && pref.v === 1 && pref.view === "village" ? "/village" : null;
  } catch {
    return null;
  }
}

/** Runs in <head> before first paint, after the not-found gate. */
export const VIEW_GATE_SCRIPT = `(function(){try{var to=(${viewRedirect.toString()})(location.pathname,localStorage.getItem(${JSON.stringify(VIEW_KEY)}));if(to)location.replace(to)}catch(e){}})();`;
