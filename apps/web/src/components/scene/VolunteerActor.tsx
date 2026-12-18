import { GroundRing } from "./architecture";
import { PersonFigure } from "./PersonFigure";
import { useLabelAnchor } from "./SceneLabels";
import { useEntityInteraction } from "./use-entity-interaction";

import type { Volunteer } from "@/types/domain";

/** A named volunteer: selectable, labelled, and moving with their role. */
export function VolunteerActor({ volunteer }: { volunteer: Volunteer }) {
  const { isSelected, isHovered, handlers } = useEntityInteraction("volunteer", volunteer.id);
  const label = useLabelAnchor(`volunteer:${volunteer.id}`, [volunteer.coordinates[0], 1.75, volunteer.coordinates[2]]);

  return (
    <group {...handlers}>
      <PersonFigure
        personId={volunteer.id}
        coatColor={volunteer.coatColor}
        onPose={(x, z) => label.current.set(x, 1.75, z)}
      >
        {/* Generous invisible hit area: the figure is small on screen */}
        <mesh position={[0, 0.75, 0]} visible={false}>
          <cylinderGeometry args={[0.45, 0.45, 1.5, 8]} />
          <meshBasicMaterial />
        </mesh>
        {(isSelected || isHovered) && <GroundRing radius={0.5} color="#7dd3fc" opacity={isSelected ? 0.9 : 0.5} />}
      </PersonFigure>
    </group>
  );
}

/** Unnamed shelter staff: part of the scene, not selectable, no profile. */
export function StaffActor({ id, coatColor }: { id: string; coatColor: string }) {
  return <PersonFigure personId={id} coatColor={coatColor} hatColor="#334155" scarfColor="#64748b" />;
}
