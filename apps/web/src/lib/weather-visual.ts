import { useTonight } from "@/lib/ops-selectors";
import { useVillageStore } from "@/store/village-store";

/**
 * What the 3D snowfall shows. In "forecast" mode it follows forecast
 * snowfall for tonight (none in the sample forecast, so no snow falls). Light
 * and Heavy are decorative overrides, labelled as such in the controls; they
 * are never presented as the local precipitation forecast.
 */
export function useEffectiveSnow(): "off" | "subtle" | "steady" {
  const mode = useVillageStore((s) => s.snowIntensity);
  const weatherLayer = useVillageStore((s) => s.layers.weather);
  const tonight = useTonight();
  if (!weatherLayer) return "off";
  if (mode !== "forecast") return mode;
  const cm = tonight?.snowfallCm ?? 0;
  if (cm <= 0) return "off";
  return cm < 2 ? "subtle" : "steady";
}
