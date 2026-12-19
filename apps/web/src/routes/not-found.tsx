import { createFileRoute } from "@tanstack/react-router";

import { NotFound } from "./__root";

/**
 * Prerendered as /not-found/index.html. Unknown paths are sent here by
 * NOT_FOUND_GATE_SCRIPT (src/lib/site.ts) before the app boots, so the server
 * HTML always matches what the client renders (no hydration mismatch).
 */
export const Route = createFileRoute("/not-found")({
  head: () => ({ meta: [{ title: "Page not found | Blanket Run" }, { name: "robots", content: "noindex" }] }),
  component: NotFound,
});
