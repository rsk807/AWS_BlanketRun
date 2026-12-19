import { OrbitControls } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import React, { useEffect, useRef } from "react";
import * as THREE from "three";

import { usePrefersReducedMotion } from "@/lib/use-reduced-motion";
import { findVehicle, trafficRegistry } from "@/simulation/registry";
import { useVillageStore } from "@/store/village-store";

import { terrainHeight } from "./village-layout";

import type { CameraPreset } from "@/types/domain";

type OrbitControlsInstance = React.ComponentRef<typeof OrbitControls>;

interface View {
  position: THREE.Vector3;
  target: THREE.Vector3;
}

// Framed for a 3/4 isometric read of the valley. Targets are the visual
// centre of the subject; HUD compensation is applied on top (see below).
const PRESET_VIEWS: Record<Exclude<CameraPreset, "deliveries">, View> = {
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

/** Frames every van that is out on a run; falls back to the overview when none are. */
function deliveriesView(): View {
  const active = (trafficRegistry.world?.vehicles ?? []).filter(
    (v) => v.phase === "outbound" || v.phase === "unloading" || v.phase === "returning" || v.phase === "waiting",
  );
  if (active.length === 0) return PRESET_VIEWS.overview;
  const centre = new THREE.Vector3();
  for (const v of active) centre.add(new THREE.Vector3(v.x, 0.6, v.z));
  centre.divideScalar(active.length);
  const spread = Math.max(...active.map((v) => Math.hypot(v.x - centre.x, v.z - centre.z)), 6);
  const offset = new THREE.Vector3(1, 0.9, 1.05).normalize().multiplyScalar(18 + spread * 1.6);
  return { target: centre, position: centre.clone().add(offset) };
}

/** Keeps the look-at point inside the valley so the village can't be lost off-screen. */
const TARGET_LIMIT = 26;

/** Building footprints the camera must stay above (x, z, clearance radius, min height). */
function buildingFloor(x: number, z: number) {
  const { centres, shelters } = useVillageStore.getState();
  let floor = 0;
  for (const b of [...centres, ...shelters]) {
    const d = Math.hypot(x - b.coordinates[0], z - b.coordinates[2]);
    if (d < 5.5) floor = Math.max(floor, 7.5);
  }
  // Clock tower on the central island.
  if (Math.hypot(x, z) < 3.5) floor = Math.max(floor, 9);
  return floor;
}
/** Offset in a building's own frame: in front (+Z), slightly to one side, above. */
const FRONT_OFFSET = new THREE.Vector3(6, 11.5, 15.5);

// Footprint of the HUD panels in CSS px (kept in sync with VillageHudOverlay).
const DESKTOP_INSPECTOR_PX = 344;
const MOBILE_SHEET_FRACTION = 0.42;
const WORLD_UP = new THREE.Vector3(0, 1, 0);

/**
 * Pans a view (camera and target together) so the subject is centred in the
 * part of the canvas not covered by HUD panels.
 */
/** Presets were composed for a wide canvas; pull back on narrower ones so the same content fits. */
const PRESET_ASPECT = 1.9;
function fitAspect(view: View, width: number, height: number): View {
  if (width === 0 || height === 0) return view;
  const aspect = width / height;
  if (aspect >= PRESET_ASPECT) return view;
  const k = Math.min(1.8, Math.sqrt(PRESET_ASPECT / aspect));
  const offset = view.position.clone().sub(view.target).multiplyScalar(k);
  return { target: view.target, position: view.target.clone().add(offset) };
}

function compensateForHud(view: View, fovDeg: number, width: number, height: number, inspectorOpen: boolean): View {
  // On desktop the inspector is docked beside the canvas, so nothing covers the scene.
  if (!inspectorOpen || width === 0 || height === 0 || width >= 768) return view;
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

/** Never let the camera sink into the hills or pass through a building or the tower. */
function keepAboveTerrain(camera: THREE.Camera) {
  const { x, z } = camera.position;
  const floor = Math.max(terrainHeight(x, z) + 2.5, buildingFloor(x, z));
  if (camera.position.y < floor) camera.position.y = floor;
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
  const handledZoom = useRef(-1);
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
    const controlsNow = controlsRef.current;
    if (cameraCommand.kind === "zoom") {
      // Dolly along the current view line, within the orbit limits. A resize
      // re-runs this effect; the nonce check stops it zooming twice.
      if (!controlsNow || handledZoom.current === cameraCommand.nonce) return;
      handledZoom.current = cameraCommand.nonce;
      const offset = camera.position.clone().sub(controlsNow.target);
      const distance = THREE.MathUtils.clamp(offset.length() * cameraCommand.factor, 9, 95);
      desiredTarget.current.copy(controlsNow.target);
      desiredPos.current.copy(controlsNow.target).add(offset.setLength(distance));
      if (followId.current) followOffset.current.copy(desiredPos.current).sub(desiredTarget.current);
      if (prefersReducedMotion) {
        camera.position.copy(desiredPos.current);
        controlsNow.update();
      } else {
        isTransitioning.current = true;
      }
      return;
    }
    followId.current = null;
    if (cameraCommand.kind === "preset") {
      view = fitAspect(
        cameraCommand.preset === "deliveries" ? deliveriesView() : PRESET_VIEWS[cameraCommand.preset],
        sizeRef.current.width,
        sizeRef.current.height,
      );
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
    if (!isTransitioning.current) {
      // Panning may not carry the look-at point out of the valley.
      const t = controls.target;
      const r = Math.hypot(t.x, t.z);
      if (r > TARGET_LIMIT) {
        const k = TARGET_LIMIT / r;
        const dx = t.x * k - t.x;
        const dz = t.z * k - t.z;
        t.x += dx;
        t.z += dz;
        camera.position.x += dx;
        camera.position.z += dz;
        controls.update();
      }
      keepAboveTerrain(camera);
      return;
    }

    // Glide the look-at point, and swing the camera around it on a sphere
    // (distance, height angle and bearing eased separately, bearing the short
    // way round). A straight-line blend between two views would dip and
    // twist the camera; this keeps every in-between view a sensible one.
    const alpha = 1 - Math.exp(-3.6 * Math.min(delta, 0.05));
    controls.target.lerp(desiredTarget.current, alpha);
    const from = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    const to = new THREE.Spherical().setFromVector3(desiredPos.current.clone().sub(desiredTarget.current));
    let dTheta = to.theta - from.theta;
    while (dTheta > Math.PI) dTheta -= Math.PI * 2;
    while (dTheta < -Math.PI) dTheta += Math.PI * 2;
    from.radius += (to.radius - from.radius) * alpha;
    from.phi += (to.phi - from.phi) * alpha;
    from.theta += dTheta * alpha;
    camera.position.setFromSpherical(from).add(controls.target);
    keepAboveTerrain(camera);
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
