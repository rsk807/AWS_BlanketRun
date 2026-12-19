import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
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
      // Not linked from anywhere: copied to 404.html after the build.
      pages: [{ path: "/not-found" }],
    }), // must come before the React plugin
    viteReact(),
  ],
});
