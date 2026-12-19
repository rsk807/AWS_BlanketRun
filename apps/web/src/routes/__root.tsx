import geistLatin from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url";
import { HeadContent, Link, Outlet, Scripts, createRootRoute } from "@tanstack/react-router";

import { INTRO_GATE_SCRIPT } from "@/components/brand/brand-assets";
import { IntroReveal } from "@/components/brand/IntroReveal";
import { AppShell } from "@/components/layout/AppShell";
import { LiveAnnouncer, OperationsRunner } from "@/components/ops/OperationsRunner";
import { TourHost } from "@/components/tour/TourHost";
import { TourOffer } from "@/components/tour/TourOffer";
import { useLocalClockDriver } from "@/lib/local-clock";
import { NOT_FOUND_GATE_SCRIPT, SITE_DESCRIPTION, SITE_NAME, SITE_URL } from "@/lib/site";
import { THEME_SCRIPT } from "@/lib/theme";
import { VIEW_GATE_SCRIPT } from "@/lib/view-preference";
import { LiveEntitySync } from "@/services/live-sync";
import { SimulationRunner } from "@/simulation/SimulationRunner";
import appCss from "@/styles/app.css?url";

import type { ReactNode } from "react";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: `${SITE_NAME} | Winter relief operations` },
      { name: "description", content: SITE_DESCRIPTION },
      { name: "theme-color", content: "#e9f1f8", media: "(prefers-color-scheme: light)" },
      { name: "theme-color", content: "#0f1115", media: "(prefers-color-scheme: dark)" },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: SITE_NAME },
      { property: "og:image", content: `${SITE_URL}/branding/blanket-run-primary.png` },
      { property: "og:image:width", content: "1122" },
      { property: "og:image:height", content: "726" },
      { property: "og:image:alt", content: "Blanket Run logo: a delivery van carrying a folded blanket" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:image", content: `${SITE_URL}/branding/blanket-run-primary.png` },
    ],
    links: [
      // The interface face is needed on every page; the others load only when used.
      { rel: "preload", href: geistLatin, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: appCss },
      // Shelter mark (Logo 1) is the application icon.
      { rel: "icon", href: "/favicon.ico", sizes: "48x48" },
      { rel: "icon", href: "/favicon-32.png", type: "image/png", sizes: "32x32" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png", sizes: "180x180" },
      { rel: "manifest", href: "/site.webmanifest" },
    ],
    // All decide before first paint: unknown paths go to the not-found page,
    // a fresh load of "/" goes to the village if that was used last, then the
    // theme class, then whether the opening reveal plays.
    scripts: [
      { children: NOT_FOUND_GATE_SCRIPT },
      { children: VIEW_GATE_SCRIPT },
      { children: THEME_SCRIPT },
      { children: INTRO_GATE_SCRIPT },
    ],
  }),
  component: RootComponent,
  notFoundComponent: NotFound,
});

function RootComponent() {
  // One shared clock, one simulation loop and one operations loop for the whole app.
  useLocalClockDriver();
  return (
    <RootDocument>
      <LiveEntitySync />
      <SimulationRunner />
      <OperationsRunner />
      <LiveAnnouncer />
      <IntroReveal />
      <AppShell>
        <Outlet />
      </AppShell>
      <TourHost />
      <TourOffer />
    </RootDocument>
  );
}

function RootDocument({ children }: Readonly<{ children: ReactNode }>) {
  return (
    // The <head> scripts set class="dark" and data-intro on <html> before
    // hydration; React never renders either attribute.
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body className="font-sans text-ink antialiased selection:bg-route-soft">
        {children}
        <Scripts />
      </body>
    </html>
  );
}

export function NotFound() {
  return (
    <div className="mx-auto max-w-md py-24 text-center">
      <p className="mono text-xs text-ink-3">404</p>
      <h1 className="mt-2 text-2xl font-medium text-ink">Page not found</h1>
      <p className="mt-2 text-sm text-ink-2">The page you followed does not exist or has moved.</p>
      <Link to="/" className="tap mt-5 inline-flex items-center text-sm font-medium text-route hover:underline">
        Back to the dashboard
      </Link>
    </div>
  );
}
