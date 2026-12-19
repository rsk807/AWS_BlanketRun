import { PerformanceMonitor } from "@react-three/drei";
import { Canvas, useFrame, type RootState } from "@react-three/fiber";
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import * as THREE from "three";

import { SHELTER_STAFF } from "@/data/initial-village";
import {
  PROFILES,
  deviceHints,
  resolveAutoQuality,
  stepDown,
  useQualitySetting,
  type QualityLevel,
} from "@/lib/graphics-quality";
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

function VillageWorld({ qualityScale, shadowMapSize }: { qualityScale: number; shadowMapSize: number }) {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const volunteers = useVillageStore((s) => s.volunteers);
  const deliveries = useVillageStore((s) => s.deliveries);
  const layers = useVillageStore((s) => s.layers);
  const live = useVillageStore((s) => s.dataMode === "live");

  return (
    <>
      <LightingAndFog shadowMapSize={shadowMapSize} />
      <CameraRig />
      <TerrainAndRoads />
      {/* Detail 0.25 / 0.6 / 1 draws about 51% / 74% / 100% of the outer forest. */}
      <Forest density={0.35 + 0.65 * qualityScale} />
      <Snowfall qualityScale={qualityScale} />
      <SceneLabelProjector />

      {layers.centres && centres.map((centre) => <DonationCentreNode key={centre.id} centre={centre} />)}
      {layers.shelters && shelters.map((shelter) => <ShelterNode key={shelter.id} shelter={shelter} />)}
      {/* Live volunteers have no position (nothing tracks them), so only the sample cast walks the village. */}
      {layers.volunteers &&
        !live &&
        volunteers.map((volunteer) => <VolunteerActor key={volunteer.id} volunteer={volunteer} />)}
      {/* Shelter staff are part of the sample scenario; the API has no staff records. */}
      {layers.volunteers &&
        !live &&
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

/**
 * With ?perf=1 in the address, publishes draw calls and triangles to
 * window.__villagePerf once a second, for measuring the quality levels.
 */
function PerfProbe() {
  const last = useRef(0);
  useFrame(({ gl, clock }) => {
    const t = clock.elapsedTime;
    if (t - last.current < 1) return;
    last.current = t;
    (window as Window & { __villagePerf?: unknown }).__villagePerf = {
      calls: gl.info.render.calls,
      triangles: gl.info.render.triangles,
      geometries: gl.info.memory.geometries,
      textures: gl.info.memory.textures,
    };
  });
  return null;
}

const subscribeVisibility = (cb: () => void) => {
  document.addEventListener("visibilitychange", cb);
  return () => document.removeEventListener("visibilitychange", cb);
};

/** The level actually rendered: the saved choice, or Auto's pick for this device. */
function useQualityLevel(): { level: QualityLevel; auto: boolean; decline: () => void } {
  const setting = useQualitySetting();
  const autoBase = useMemo(() => resolveAutoQuality(deviceHints()), []);
  const [autoLevel, setAutoLevel] = useState<QualityLevel>(autoBase);
  const auto = setting === "auto";
  const decline = useCallback(() => setAutoLevel((l) => stepDown(l)), []);
  return { level: auto ? autoLevel : setting, auto, decline };
}

export default function VillageCanvas() {
  const { level, auto, decline } = useQualityLevel();
  const profile = PROFILES[level];
  const perf = useMemo(() => new URLSearchParams(window.location.search).has("perf"), []);
  // Hidden tabs draw nothing (browsers also throttle, but this stops the simulation frames too).
  const hidden = useSyncExternalStore(
    subscribeVisibility,
    () => document.hidden,
    () => false,
  );
  const dpr = Math.min(profile.maxDpr, window.devicePixelRatio || 1);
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
          // Antialiasing is fixed when the context is created, so a change of level rebuilds it.
          key={profile.antialias ? "aa" : "no-aa"}
          shadows={profile.shadows ? "percentage" : false}
          dpr={dpr}
          frameloop={hidden ? "never" : "always"}
          camera={{ position: [32, 27, 33], fov: 30, near: 0.5, far: 240 }}
          gl={{
            antialias: profile.antialias,
            powerPreference: "high-performance",
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.0,
          }}
          onCreated={handleCreated}
          onPointerMissed={() => useVillageStore.getState().selectEntity(null)}
          className="h-full w-full touch-none"
          style={{ opacity: ready ? 1 : 0, transition: "opacity 400ms ease-out" }}
        >
          {/* Under Auto, a frame rate that stays low steps the level down. Never up again in a session, so it can't oscillate. */}
          <PerformanceMonitor onDecline={auto ? decline : undefined} flipflops={2}>
            <Suspense fallback={null}>
              <VillageWorld qualityScale={profile.detail} shadowMapSize={profile.shadowMapSize} />
              <FirstFrameSignal onReady={handleReady} />
              {perf && <PerfProbe />}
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
