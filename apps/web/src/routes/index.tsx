import { createFileRoute } from "@tanstack/react-router";

import { VillageHudOverlay } from "@/components/hud/VillageHudOverlay";
import { VillageSceneLoader } from "@/components/scene/VillageSceneLoader";

export const Route = createFileRoute("/")({
  head: () => ({ meta: [{ title: "Blanket Run | Winter village" }] }),
  component: HomePage,
});

function HomePage() {
  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0c1729]">
      <h1 className="sr-only">Blanket Run winter village</h1>
      <VillageSceneLoader />
      <VillageHudOverlay />
    </div>
  );
}
