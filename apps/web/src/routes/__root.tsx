import { HeadContent, Link, Outlet, Scripts, createRootRoute } from "@tanstack/react-router";

import { INTRO_GATE_SCRIPT } from "@/components/brand/brand-assets";
import { IntroReveal } from "@/components/brand/IntroReveal";
import { AppShell } from "@/components/layout/AppShell";
import { useLocalClockDriver } from "@/lib/local-clock";
import { SimulationRunner } from "@/simulation/SimulationRunner";
import appCss from "@/styles/app.css?url";

import type { ReactNode } from "react";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: "Blanket Run | Winter Relief & 3D Dispatch Platform" },
      {
        name: "description",
        content:
          "Interactive 3D winter village for donation inventory and volunteer coordination. Preview build with sample data.",
      },
      { name: "theme-color", content: "#0a1322" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      // Shelter mark (Logo 1) is the application icon.
      { rel: "icon", href: "/favicon.ico", sizes: "48x48" },
      { rel: "icon", href: "/favicon-32.png", type: "image/png", sizes: "32x32" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png", sizes: "180x180" },
      { rel: "manifest", href: "/site.webmanifest" },
      // The reveal's logo images are preloaded automatically: React 19 emits
      // preload links for images rendered on the server.
    ],
    // Decides before first paint whether the opening reveal plays.
    scripts: [{ children: INTRO_GATE_SCRIPT }],
  }),
  component: RootComponent,
  notFoundComponent: NotFound,
});

function RootComponent() {
  // One shared clock and one simulation loop for the whole app.
  useLocalClockDriver();
  return (
    <RootDocument>
      <SimulationRunner />
      <IntroReveal />
      <AppShell>
        <Outlet />
      </AppShell>
    </RootDocument>
  );
}

function RootDocument({ children }: Readonly<{ children: ReactNode }>) {
  return (
    // The <head> gate script adds data-intro to <html> before hydration.
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body className="bg-navy-950 font-sans text-slate-100 antialiased selection:bg-amber-400/30 selection:text-amber-200">
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function NotFound() {
  return (
    <div className="py-24 text-center">
      <p className="text-xs font-medium text-slate-400">404</p>
      <h1 className="mt-2 font-display text-2xl font-semibold text-white">Page not found</h1>
      <Link to="/" className="mt-4 inline-block text-sm text-sky-300 hover:text-sky-200">
        Back to the village
      </Link>
    </div>
  );
}
