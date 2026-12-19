/** Public origin, used for canonical URLs, the sitemap and social previews. */
export const SITE_URL = "https://blanket-run.antiroot.tech";

export const SITE_NAME = "Blanket Run";

export const SITE_DESCRIPTION =
  "Winter-relief coordination: donated blankets and jackets, collection centres, volunteer pickups and shelter demand driven by the overnight forecast.";

/** Drops a trailing slash so "/map/" and "/map" compare equal (hosting adds one). */
export function normalizePath(pathname: string) {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") || "/" : pathname;
}

/**
 * Every page prerendered at build time. Kept in step with src/routes by a
 * test (site.test.ts).
 */
export const PRERENDERED_PATHS = [
  "/",
  "/map",
  "/village",
  "/inventory",
  "/shelters",
  "/volunteer",
  "/concurrency",
  "/activity",
  "/admin",
  "/login",
  "/not-found",
] as const;

/**
 * Where an initial page load should go instead, or null to stay. Self-contained
 * (no imports, no closures) because its source is inlined into the page head.
 */
export function notFoundRedirect(pathname: string, known: readonly string[]): string | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  return known.includes(path) ? null : "/not-found";
}

/**
 * Hosting answers unknown paths with the overview's HTML (Amplify's 404-200
 * rewrite to /index.html). Hydrating that HTML at an unknown URL would make
 * the client render a different page than the server did (React error #418),
 * so before anything boots, unknown paths move to the prerendered not-found
 * page, whose HTML matches what the client renders there.
 */
export const NOT_FOUND_GATE_SCRIPT = `(function(){var to=(${notFoundRedirect.toString()})(location.pathname,${JSON.stringify(PRERENDERED_PATHS)});if(to)location.replace(to)})();`;

/** Route head entries: title, description, canonical link and social cards. */
export function pageHead(path: string, title: string, description = SITE_DESCRIPTION) {
  const fullTitle = path === "/" ? `${SITE_NAME} | Winter relief operations` : `${title} | ${SITE_NAME}`;
  const url = `${SITE_URL}${path === "/" ? "/" : path}`;
  return {
    meta: [
      { title: fullTitle },
      { name: "description", content: description },
      { property: "og:title", content: fullTitle },
      { property: "og:description", content: description },
      { property: "og:url", content: url },
      { name: "twitter:title", content: fullTitle },
      { name: "twitter:description", content: description },
    ],
    links: [{ rel: "canonical", href: url }],
  };
}
