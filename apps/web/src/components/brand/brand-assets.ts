/**
 * Brand asset paths (served from /public/branding).
 *
 * - Shelter mark (Logo 1): the compact application identity. Navbar, loading
 *   indicators, favicon and app icons.
 * - Delivery logo (Logo 2): the primary brand. Opening reveal and landing page.
 *   The emblem and wordmark are the two halves of the same artwork, used to
 *   stage the reveal.
 */
export const BRAND = {
  icon: "/branding/blanket-run-icon-compact.webp",
  primary: "/branding/blanket-run-primary.webp",
  emblem: "/branding/blanket-run-emblem.webp",
  wordmark: "/branding/blanket-run-wordmark.webp",
  /** Intrinsic sizes, so images reserve space and never shift layout. */
  size: {
    icon: [128, 128],
    primary: [1122, 726],
    emblem: [1122, 586],
    wordmark: [1122, 136],
  },
} as const;

/** sessionStorage key: the full intro plays once per browser session. */
export const INTRO_SEEN_KEY = "br-intro-seen";

/**
 * Runs in <head> before first paint. Decides whether the opening reveal plays
 * and records it on <html data-intro>, so the server-rendered overlay can be
 * hidden by CSS immediately on repeat visits, with no flash and no hydration
 * mismatch (React never renders that attribute).
 *   play    - first visit this session, motion allowed
 *   reduced - first visit this session, prefers-reduced-motion
 *   skip    - already seen this session (refresh / new tab from same session)
 */
export const INTRO_GATE_SCRIPT = `(function(){try{var d=document.documentElement;var seen=sessionStorage.getItem(${JSON.stringify(
  INTRO_SEEN_KEY,
)});var rm=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;d.setAttribute("data-intro",seen?"skip":rm?"reduced":"play");}catch(e){document.documentElement.setAttribute("data-intro","skip");}})();`;
