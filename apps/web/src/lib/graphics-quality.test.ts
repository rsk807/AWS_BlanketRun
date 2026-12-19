import { describe, expect, test } from "bun:test";

import { PROFILES, parseQualitySetting, resolveAutoQuality, stepDown } from "./graphics-quality";

describe("graphics quality", () => {
  test("auto is conservative on weak or unknown hardware", () => {
    expect(resolveAutoQuality({ cores: 4, memoryGb: 8 })).toBe("low");
    expect(resolveAutoQuality({ cores: 8, memoryGb: 2 })).toBe("low");
    expect(resolveAutoQuality({})).toBe("balanced");
    expect(resolveAutoQuality({ cores: 8, coarsePointer: true })).toBe("balanced");
    expect(resolveAutoQuality({ cores: 10, reducedMotion: true })).toBe("balanced");
    expect(resolveAutoQuality({ cores: 10 })).toBe("high");
    expect(resolveAutoQuality({ cores: 10, memoryGb: 8 })).toBe("high");
  });

  test("levels only ever get cheaper going down", () => {
    expect(stepDown("high")).toBe("balanced");
    expect(stepDown("balanced")).toBe("low");
    expect(stepDown("low")).toBe("low");
    expect(PROFILES.low.maxDpr).toBeLessThan(PROFILES.balanced.maxDpr);
    expect(PROFILES.balanced.maxDpr).toBeLessThan(PROFILES.high.maxDpr);
    expect(PROFILES.low.shadows).toBe(false);
    expect(PROFILES.low.detail).toBeLessThan(PROFILES.high.detail);
  });

  test("unknown stored values fall back to auto", () => {
    expect(parseQualitySetting("low")).toBe("low");
    expect(parseQualitySetting(null)).toBe("auto");
    expect(parseQualitySetting("ultra")).toBe("auto");
  });
});
