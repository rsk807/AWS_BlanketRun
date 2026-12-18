import React from "react";
import { VillageSceneLoader } from "@/components/scene/VillageSceneLoader";
import { VillageHudOverlay } from "@/components/hud/VillageHudOverlay";

export default function HomePage() {
  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0c1729]">
      <h1 className="sr-only">Blanket Run winter village</h1>
      <VillageSceneLoader />
      <VillageHudOverlay />
    </div>
  );
}
