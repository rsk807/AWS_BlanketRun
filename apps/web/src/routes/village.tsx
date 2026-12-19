import { createFileRoute } from "@tanstack/react-router";

import { VillageWorkspace } from "@/components/hud/VillageHudOverlay";
import { VillageSceneLoader } from "@/components/scene/VillageSceneLoader";
import { pageHead } from "@/lib/site";

export const Route = createFileRoute("/village")({
  head: () =>
    pageHead("/village", "3D village", "A navigable 3D winter village of the same centres, shelters and deliveries."),
  component: VillagePage,
});

function VillagePage() {
  return (
    <div className="relative h-full w-full overflow-hidden">
      <h1 className="sr-only">3D village</h1>
      <VillageWorkspace scene={<VillageSceneLoader />} />
    </div>
  );
}
