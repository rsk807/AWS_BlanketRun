import { useFrame } from "@react-three/fiber";
import { useRef, type ReactNode } from "react";

import { usePrefersReducedMotion } from "@/lib/use-reduced-motion";
import { findPerson } from "@/simulation/registry";

import type * as THREE from "three";

const SKIN = "#e2bfa1";
const TROUSERS = "#283244";
const BOOTS = "#3a2a1f";
/** Hip pivot height and leg swing; the people simulation's stride rate is tuned to these. */
const HIP_HEIGHT = 0.5;
const LEG_SWING = 0.55;

/**
 * A winter figure driven by the people simulation: parka with collar and
 * reflective band, knit hat, scarf, mittens, boots. Walks with a proper gait
 * (opposed arm and leg swing, slight bob) and rests with gentle breathing.
 * Pose and visibility come from the simulation every frame.
 */
export function PersonFigure({
  personId,
  coatColor,
  hatColor = "#1e293b",
  scarfColor = "#c2410c",
  onPose,
  children,
}: {
  personId: string;
  coatColor: string;
  hatColor?: string;
  scarfColor?: string;
  /** Called each frame with the current world position (for labels). */
  onPose?: (x: number, z: number) => void;
  children?: ReactNode;
}) {
  const root = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const legL = useRef<THREE.Group>(null);
  const legR = useRef<THREE.Group>(null);
  const armL = useRef<THREE.Group>(null);
  const armR = useRef<THREE.Group>(null);
  const bundle = useRef<THREE.Group>(null);
  const reduced = usePrefersReducedMotion();

  // 0 standing … 1 full stride; eased so starting and stopping never snap the limbs.
  const gait = useRef(0);

  useFrame((state, delta) => {
    const p = findPerson(personId);
    const g = root.current;
    if (!g) return;
    g.visible = !!p?.visible;
    if (!p) return;
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.yaw;
    onPose?.(p.x, p.z);

    const target = p.walking && !reduced ? 1 : 0;
    gait.current += (target - gait.current) * Math.min(1, delta * 10);
    const t = state.clock.elapsedTime;
    const legAngle = Math.sin(p.stride) * LEG_SWING * gait.current;
    const carry = p.carrying ? -1.05 : 0;
    if (legL.current) legL.current.rotation.x = legAngle;
    if (legR.current) legR.current.rotation.x = -legAngle;
    if (armL.current) armL.current.rotation.x = carry || -legAngle * 0.8;
    if (armR.current) armR.current.rotation.x = carry || legAngle * 0.8;
    if (body.current) {
      // Legs pivot at the hip, so a swung leg is shorter vertically: lower the
      // hips by exactly that much and the planted boot stays on the ground.
      const drop = HIP_HEIGHT * (1 - Math.cos(legAngle));
      const breathe = reduced ? 0 : Math.sin(t * 1.7 + personId.length) * 0.008 * (1 - gait.current);
      body.current.position.y = breathe - drop;
    }
    if (bundle.current) bundle.current.visible = p.carrying;
  });

  return (
    <group ref={root} visible={false}>
      {/* Soft contact shadow */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]} renderOrder={1}>
        <circleGeometry args={[0.3, 16]} />
        <meshBasicMaterial color="#0b1220" transparent opacity={0.22} depthWrite={false} />
      </mesh>

      <group ref={body}>
        {/* Legs pivot at the hip */}
        {(
          [
            [-0.09, legL],
            [0.09, legR],
          ] as const
        ).map(([x, ref]) => (
          <group key={x} ref={ref} position={[x, HIP_HEIGHT, 0]}>
            <mesh position={[0, -0.22, 0]} castShadow>
              <capsuleGeometry args={[0.068, 0.3, 4, 8]} />
              <meshStandardMaterial color={TROUSERS} roughness={0.9} />
            </mesh>
            <mesh position={[0, -0.44, 0.035]} castShadow>
              <boxGeometry args={[0.13, 0.13, 0.23]} />
              <meshStandardMaterial color={BOOTS} roughness={0.85} />
            </mesh>
            {/* Snow on the boot toe */}
            <mesh position={[0, -0.37, 0.1]}>
              <boxGeometry args={[0.13, 0.02, 0.08]} />
              <meshStandardMaterial color="#eef4fb" roughness={0.95} />
            </mesh>
          </group>
        ))}

        {/* Parka: body, hem, collar, zip and reflective band */}
        <mesh position={[0, 0.78, 0]} castShadow>
          <capsuleGeometry args={[0.2, 0.36, 6, 14]} />
          <meshStandardMaterial color={coatColor} roughness={0.72} />
        </mesh>
        <mesh position={[0, 0.56, 0]}>
          <cylinderGeometry args={[0.215, 0.225, 0.08, 14]} />
          <meshStandardMaterial color={coatColor} roughness={0.75} />
        </mesh>
        <mesh position={[0, 0.7, 0]}>
          <cylinderGeometry args={[0.206, 0.206, 0.045, 14, 1, true]} />
          <meshStandardMaterial color="#e5edf6" emissive="#9fb4cc" emissiveIntensity={0.35} roughness={0.4} />
        </mesh>
        <mesh position={[0, 0.8, 0.2]}>
          <boxGeometry args={[0.018, 0.4, 0.01]} />
          <meshStandardMaterial color="#cbd5e1" roughness={0.5} />
        </mesh>
        <mesh position={[0, 1.05, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.13, 0.055, 8, 16]} />
          <meshStandardMaterial color={scarfColor} roughness={0.85} />
        </mesh>

        {/* Arms pivot at the shoulder, mittens at the ends */}
        {(
          [
            [-0.25, armL],
            [0.25, armR],
          ] as const
        ).map(([x, ref]) => (
          <group key={x} ref={ref} position={[x, 0.98, 0]}>
            <mesh position={[0, -0.18, 0]} castShadow>
              <capsuleGeometry args={[0.058, 0.26, 4, 8]} />
              <meshStandardMaterial color={coatColor} roughness={0.72} />
            </mesh>
            <mesh position={[0, -0.36, 0]}>
              <sphereGeometry args={[0.055, 10, 8]} />
              <meshStandardMaterial color="#1f2937" roughness={0.9} />
            </mesh>
          </group>
        ))}

        {/* Folded blanket bundle when carrying a delivery */}
        <group ref={bundle} position={[0, 0.8, 0.34]} visible={false}>
          <mesh castShadow>
            <boxGeometry args={[0.42, 0.22, 0.26]} />
            <meshStandardMaterial color="#b9813a" roughness={0.9} />
          </mesh>
          <mesh>
            <boxGeometry args={[0.43, 0.035, 0.265]} />
            <meshStandardMaterial color="#e8dcc6" roughness={0.9} />
          </mesh>
        </group>

        {/* Head and knit hat with cuff and pompom */}
        <mesh position={[0, 1.2, 0]} castShadow>
          <sphereGeometry args={[0.145, 16, 14]} />
          <meshStandardMaterial color={SKIN} roughness={0.8} />
        </mesh>
        <mesh position={[0, 1.255, -0.005]} castShadow>
          <sphereGeometry args={[0.152, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5]} />
          <meshStandardMaterial color={hatColor} roughness={0.92} />
        </mesh>
        <mesh position={[0, 1.255, -0.005]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.15, 0.028, 6, 18]} />
          <meshStandardMaterial color={hatColor} roughness={0.95} />
        </mesh>
        <mesh position={[0, 1.42, -0.01]}>
          <sphereGeometry args={[0.045, 8, 8]} />
          <meshStandardMaterial color="#e2e8f0" roughness={0.9} />
        </mesh>
      </group>
      {children}
    </group>
  );
}
