import { PerformanceMonitor } from "@react-three/drei";
import { Canvas, useFrame, type RootState } from "@react-three/fiber";
import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";

import { SHELTER_STAFF } from "@/data/initial-village";
import { useVillageStore } from "@/store/village-store";

import { CameraRig } from "./CameraRig";
import { DeliveryVehicle } from "./DeliveryVehicle";
import { DonationCentreNode } from "./DonationCentreNode";
import { Forest } from "./Forest";
import { LightingAndFog } from "./LightingAndFog";
import { LabelRegistryProvider, SceneLabelOverlay, SceneLabelProjector } from "./SceneLabels";
import { SelectedRoute } from "./SelectedRoute";
import { ShelterNode } from "./ShelterNode";
import { Snowfall } from "./Snowfall";
import { TerrainAndRoads } from "./TerrainAndRoads";
import { VillageLoadingFallback } from "./VillageLoadingFallback";
import { StaffActor, VolunteerActor } from "./VolunteerActor";

function VillageWorld({ qualityScale }: { qualityScale: number }) {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const volunteers = useVillageStore((s) => s.volunteers);
  const deliveries = useVillageStore((s) => s.deliveries);
  const layers = useVillageStore((s) => s.layers);

  return (
    <>
      <LightingAndFog qualityScale={qualityScale} />
      <CameraRig />
      <TerrainAndRoads />
      <Forest />
      <Snowfall qualityScale={qualityScale} />
      <SceneLabelProjector />

      {layers.centres && centres.map((centre) => <DonationCentreNode key={centre.id} centre={centre} />)}
      {layers.shelters && shelters.map((shelter) => <ShelterNode key={shelter.id} shelter={shelter} />)}
      {layers.volunteers && volunteers.map((volunteer) => <VolunteerActor key={volunteer.id} volunteer={volunteer} />)}
      {layers.volunteers &&
        SHELTER_STAFF.map((member) => <StaffActor key={member.id} id={member.id} coatColor={member.coatColor} />)}
      {layers.routes && <SelectedRoute />}

      {layers.deliveries && deliveries.map((delivery) => <DeliveryVehicle key={delivery.id} delivery={delivery} />)}
    </>
  );
}

/** Signals once the first frame has actually been drawn. */
function FirstFrameSignal({ onReady }: { onReady: () => void }) {
  const fired = useRef(false);
  useFrame(() => {
    if (fired.current) return;
    fired.current = true;
    onReady();
  });
  return null;
}

export default function VillageCanvas() {
  const [dpr, setDpr] = useState(1.5);
  const [qualityScale, setQualityScale] = useState(1);
  const [ready, setReady] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const cleanupRef = useRef<(() => void) | null>(null);

  const handleCreated = useCallback((state: RootState) => {
    const canvas = state.gl.domElement;
    const onLost = (event: Event) => {
      event.preventDefault(); // allow the browser to restore the context
      setContextLost(true);
    };
    const onRestored = () => setContextLost(false);
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);
    cleanupRef.current = () => {
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
    };
  }, []);

  useEffect(() => () => cleanupRef.current?.(), []);

  const handleReady = useCallback(() => {
    setReady(true);
    useVillageStore.getState().setSceneReady(true);
  }, []);
  // The scene is gone when the village view unmounts.
  useEffect(() => () => useVillageStore.getState().setSceneReady(false), []);

  return (
    <LabelRegistryProvider>
      <div
        className="relative h-full w-full"
        role="img"
        aria-label="Interactive 3D village of collection centres, shelters and delivery vans. Drag to orbit, scroll or use the zoom buttons, and select a location from the toolbar search."
        aria-describedby="village-text-alternative"
      >
        <Canvas
          shadows="percentage"
          dpr={dpr}
          camera={{ position: [32, 27, 33], fov: 30, near: 0.5, far: 240 }}
          gl={{
            antialias: true,
            powerPreference: "high-performance",
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.0,
          }}
          onCreated={handleCreated}
          onPointerMissed={() => useVillageStore.getState().selectEntity(null)}
          className="h-full w-full touch-none"
          style={{ opacity: ready ? 1 : 0, transition: "opacity 400ms ease-out" }}
        >
          <PerformanceMonitor
            onIncline={() => {
              setDpr(Math.min(2, window.devicePixelRatio || 1));
              setQualityScale(1);
            }}
            onDecline={() => {
              setDpr(1);
              setQualityScale(0.6);
            }}
          >
            <Suspense fallback={null}>
              <VillageWorld qualityScale={qualityScale} />
              <FirstFrameSignal onReady={handleReady} />
            </Suspense>
          </PerformanceMonitor>
        </Canvas>
        <SceneLabelOverlay />

        {!ready && (
          <div className="absolute inset-0">
            <VillageLoadingFallback />
          </div>
        )}
        {contextLost && (
          <div className="absolute inset-0 z-20">
            <VillageLoadingFallback error="The graphics context was lost. The browser will try to restore it automatically." />
          </div>
        )}
      </div>
    </LabelRegistryProvider>
  );
}
