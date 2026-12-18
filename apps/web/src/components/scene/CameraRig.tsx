import { OrbitControls } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import React, { useEffect, useRef } from "react";
import * as THREE from "three";

import { usePrefersReducedMotion } from "@/lib/use-reduced-motion";
import { findVehicle } from "@/simulation/registry";
import { useVillageStore } from "@/store/village-store";

import type { CameraPreset } from "@/types/domain";

type OrbitControlsInstance = React.ComponentRef<typeof OrbitControls>;

interface View {
  position: THREE.Vector3;
  target: THREE.Vector3;
}

// Framed for a 3/4 isometric read of the valley. Targets are the visual
// centre of the subject; HUD compensation is applied on top (see below).
const PRESET_VIEWS: Record<CameraPreset, View> = {
  overview: {
    position: new THREE.Vector3(33, 28, 31),
    target: new THREE.Vector3(2.2, 0, -1.2),
  },
  centres: {
    position: new THREE.Vector3(10, 18, 13),
    target: new THREE.Vector3(-8.4, 0.6, -4.8),
  },
  shelters: {
    position: new THREE.Vector3(29, 20, 22),
    target: new THREE.Vector3(6.2, 0.6, 2.2),
  },
};

const FOCUS_OFFSET = new THREE.Vector3(14, 13.5, 16);
/** Offset in a building's own frame: in front (+Z), slightly to one side, above. */
const FRONT_OFFSET = new THREE.Vector3(7, 13.5, 18);

// Footprint of the HUD panels in CSS px (kept in sync with VillageHudOverlay).
const DESKTOP_INSPECTOR_PX = 344;
const MOBILE_SHEET_FRACTION = 0.42;
const WORLD_UP = new THREE.Vector3(0, 1, 0);

/**
 * Pans a view (camera and target together) so the subject is centred in the
 * part of the canvas not covered by HUD panels.
 */
function compensateForHud(view: View, fovDeg: number, width: number, height: number, inspectorOpen: boolean): View {
  if (!inspectorOpen || width === 0 || height === 0) return view;
  const forward = view.target.clone().sub(view.position);
  const distance = forward.length();
  forward.normalize();
  const right = new THREE.Vector3().crossVectors(forward, WORLD_UP).normalize();
  const up = new THREE.Vector3().crossVectors(right, forward).normalize();

  const visibleH = 2 * distance * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2);
  const visibleW = visibleH * (width / height);

  const shift = new THREE.Vector3();
  if (width >= 768) {
    // Inspector on the right: move the camera right so content shifts left.
    shift.addScaledVector(right, (DESKTOP_INSPECTOR_PX / 2 / width) * visibleW);
  } else {
    // Bottom sheet: move the camera down so content shifts up.
    shift.addScaledVector(up, -(MOBILE_SHEET_FRACTION / 2) * visibleH);
  }
  return {
    position: view.position.clone().add(shift),
    target: view.target.clone().add(shift),
  };
}

export function CameraRig() {
  const controlsRef = useRef<OrbitControlsInstance>(null);
  const cameraCommand = useVillageStore((s) => s.cameraCommand);
  const prefersReducedMotion = usePrefersReducedMotion();
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  // Read the latest size at command time without re-running the camera effect
  // on every resize event (which would override the user's orbit).
  const sizeRef = useRef(size);
  sizeRef.current = size;

  const desiredPos = useRef(PRESET_VIEWS.overview.position.clone());
  const desiredTarget = useRef(PRESET_VIEWS.overview.target.clone());
  const isTransitioning = useRef(false);
  const initialised = useRef(false);
  /** Van being followed, and the HUD/framing offset kept while following. */
  const followId = useRef<string | null>(null);
  const followOffset = useRef(new THREE.Vector3());
  const followShift = useRef(new THREE.Vector3());

  // Narrow or portrait viewports need the camera further back to keep the
  // valley's width in frame. Rounded so it only changes across real layout
  // changes, not on every resize event.
  const aspect = size.height > 0 ? size.width / size.height : 1.6;
  const distanceScale = Math.round(Math.min(1.9, Math.max(1, Math.sqrt(1.5 / aspect))) * 10) / 10;

  useEffect(() => {
    let view: View;
    followId.current = null;
    if (cameraCommand.kind === "preset") {
      view = PRESET_VIEWS[cameraCommand.preset];
    } else if (cameraCommand.kind === "follow") {
      const v = findVehicle(cameraCommand.vehicleId);
      const target = v ? new THREE.Vector3(v.x, 0.6, v.z) : PRESET_VIEWS.overview.target.clone();
      view = { target, position: target.clone().add(FOCUS_OFFSET) };
      followId.current = v ? cameraCommand.vehicleId : null;
    } else {
      const target = new THREE.Vector3(...cameraCommand.target).setY(0.6);
      const offset =
        cameraCommand.facing === undefined
          ? FOCUS_OFFSET.clone()
          : FRONT_OFFSET.clone().applyAxisAngle(WORLD_UP, cameraCommand.facing);
      view = { target, position: target.clone().add(offset) };
    }

    const offset = view.position.clone().sub(view.target).multiplyScalar(distanceScale);
    const scaled: View = { target: view.target.clone(), position: view.target.clone().add(offset) };
    // HUD state is read at command time only, so toggling the inspector does
    // not yank the camera away from a view the user has orbited to.
    const fov = (camera as THREE.PerspectiveCamera).fov ?? 30;
    const framed = compensateForHud(
      scaled,
      fov,
      sizeRef.current.width,
      sizeRef.current.height,
      useVillageStore.getState().isHudOpen,
    );
    desiredTarget.current.copy(framed.target);
    desiredPos.current.copy(framed.position);
    followShift.current.copy(framed.target).sub(scaled.target);
    followOffset.current.copy(framed.position).sub(framed.target);

    const controls = controlsRef.current;
    const snap = prefersReducedMotion || !initialised.current;
    if (snap && controls) {
      camera.position.copy(desiredPos.current);
      controls.target.copy(desiredTarget.current);
      controls.update();
      isTransitioning.current = false;
      initialised.current = true;
    } else {
      isTransitioning.current = true;
    }
  }, [cameraCommand, prefersReducedMotion, camera, distanceScale]);

  useFrame((_, delta) => {
    const controls = controlsRef.current;
    if (!controls) return;

    // Following a van: aim at where it is now (plus the HUD framing shift).
    if (followId.current) {
      const v = findVehicle(followId.current);
      if (v) {
        const aim = new THREE.Vector3(v.x, 0.6, v.z).add(followShift.current);
        if (isTransitioning.current) {
          desiredTarget.current.copy(aim);
          desiredPos.current.copy(aim).add(followOffset.current);
        } else {
          // Arrived: glide target and camera together, keeping the user's orbit.
          const k = 1 - Math.exp(-4 * Math.min(delta, 0.05));
          const move = aim.sub(controls.target).multiplyScalar(k);
          controls.target.add(move);
          camera.position.add(move);
          controls.update();
          return;
        }
      }
    }
    if (!isTransitioning.current) return;

    const alpha = 1 - Math.exp(-3.6 * Math.min(delta, 0.05));
    camera.position.lerp(desiredPos.current, alpha);
    controls.target.lerp(desiredTarget.current, alpha);
    controls.update();

    if (
      camera.position.distanceTo(desiredPos.current) < 0.05 &&
      controls.target.distanceTo(desiredTarget.current) < 0.05
    ) {
      isTransitioning.current = false;
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping={!prefersReducedMotion}
      dampingFactor={0.08}
      rotateSpeed={0.55}
      zoomSpeed={0.8}
      panSpeed={0.7}
      minDistance={9}
      maxDistance={95}
      minPolarAngle={0.35}
      maxPolarAngle={Math.PI / 2.35}
      onStart={() => {
        // Any direct manipulation cancels an in-flight camera transition.
        isTransitioning.current = false;
      }}
    />
  );
}
