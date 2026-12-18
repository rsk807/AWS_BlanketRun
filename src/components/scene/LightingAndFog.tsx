"use client";

import React from "react";

export const SKY_COLOR = "#0c1729";

/**
 * Blue-hour moonlight: a cool key light with crisp shadows, a sky/snow
 * hemisphere fill, and a faint warm counter-light. Warm practical lights
 * (windows, lamps, porches) are provided by the buildings themselves.
 */
export function LightingAndFog({ qualityScale = 1 }: { qualityScale?: number }) {
  const shadowSize = qualityScale < 0.8 ? 1024 : 2048;

  return (
    <>
      <color attach="background" args={[SKY_COLOR]} />
      {/* Linear fog keeps the village crisp and dissolves the distant ridges */}
      <fog attach="fog" args={[SKY_COLOR, 52, 150]} />

      <hemisphereLight args={["#a9c6ea", "#3a4660", 1.05]} />

      <directionalLight
        position={[-18, 30, 14]}
        intensity={1.9}
        color="#dce8ff"
        castShadow
        shadow-mapSize-width={shadowSize}
        shadow-mapSize-height={shadowSize}
        shadow-camera-near={5}
        shadow-camera-far={80}
        shadow-camera-left={-27}
        shadow-camera-right={27}
        shadow-camera-top={27}
        shadow-camera-bottom={-27}
        shadow-bias={-0.0005}
        shadow-normalBias={0.03}
      />

      <directionalLight position={[16, 8, -18]} intensity={0.22} color="#f6b56a" />
    </>
  );
}
