import { BRAND } from "@/components/brand/brand-assets";

/**
 * Landing brand moment on the village: the delivery logo (Logo 2) on a small
 * glass plate. Desktop only, so the village stays the focus on small screens
 * (the navbar carries the shelter mark there). Purely presentational: it never
 * takes pointer input, so it can never get in the way of selecting buildings.
 */
export function BrandPlate() {
  return (
    <div data-hud-panel className="glass animate-panel-in pointer-events-none rounded-xl px-3.5 py-3">
      <img
        src={BRAND.primary}
        width={BRAND.size.primary[0]}
        height={BRAND.size.primary[1]}
        alt="Blanket Run"
        decoding="async"
        draggable={false}
        className="block h-auto w-[150px] select-none"
      />
    </div>
  );
}
