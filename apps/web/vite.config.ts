import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type UserConfig } from "vite";

import { checkAuthConfig } from "./src/lib/auth-config-check";

export default defineConfig(({ mode }) => {
  const problem = checkAuthConfig({ ...loadEnv(mode, process.cwd(), ""), ...process.env });
  if (problem) throw new Error(`Build refused: ${problem}`);
  return config;
});

const config = {
  server: {
    port: 3000,
  },
  resolve: {
    // Resolves the `@/*` alias from tsconfig.json.
    tsconfigPaths: true,
  },
  plugins: [
    tailwindcss(),
    // All routes render from client-side sample data, so they are prerendered
    // to static HTML at build time (parity with the previous Next.js output).
    tanstackStart({
      prerender: {
        enabled: true,
        crawlLinks: true,
        failOnError: true,
      },
      // Not linked from anywhere, so the crawler can't find them: listed here.
      // /login is the sign-in design preview (authentication is off).
      pages: [{ path: "/not-found" }, { path: "/login" }],
    }), // must come before the React plugin
    viteReact(),
  ],
} satisfies UserConfig;
