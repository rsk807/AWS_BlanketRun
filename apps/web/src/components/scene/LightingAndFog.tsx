import { useThree } from "@react-three/fiber";
import { useEffect } from "react";

import { useLighting } from "./lighting-presets";

/**
 * Sky, fog and the global lights for the selected time of day. Warm practical
 * lights (windows, lamps, porches) live with the buildings and scale with the
 * same preset.
 */
export function LightingAndFog({ qualityScale = 1 }: { qualityScale?: number }) {
  const preset = useLighting();
  const gl = useThree((s) => s.gl);
  const shadowSize = qualityScale < 0.8 ? 1024 : 2048;

  useEffect(() => {
    gl.toneMappingExposure = preset.exposure;
  }, [gl, preset.exposure]);

  return (
    <>
      <color attach="background" args={[preset.sky]} />
      {/* Linear fog keeps the village crisp and dissolves the distant ridges */}
      <fog attach="fog" args={[preset.sky, preset.fogNear, preset.fogFar]} />

      <hemisphereLight args={[preset.hemiSky, preset.hemiGround, preset.hemiIntensity]} />

      <directionalLight
        position={preset.keyPosition}
        intensity={preset.keyIntensity}
        color={preset.keyColor}
        castShadow
        shadow-mapSize-width={shadowSize}
        shadow-mapSize-height={shadowSize}
        shadow-camera-near={5}
        shadow-camera-far={90}
        shadow-camera-left={-27}
        shadow-camera-right={27}
        shadow-camera-top={27}
        shadow-camera-bottom={-27}
        shadow-bias={-0.0005}
        shadow-normalBias={0.03}
      />

      <directionalLight position={[16, 8, -18]} intensity={preset.fillIntensity} color={preset.fillColor} />
    </>
  );
}
