import { useRouterState } from "@tanstack/react-router";
import { useEffect, useState, type CSSProperties } from "react";

import { normalizePath } from "@/lib/site";
import { useVillageStore } from "@/store/village-store";

import { BRAND, INTRO_SEEN_KEY } from "./brand-assets";

/** Earliest the reveal may leave, measured from navigation start (ms). */
const MIN_VISIBLE = { play: 2300, reduced: 700 } as const;
/** Never hold the app back longer than this, even on slow connections. */
const MAX_VISIBLE = 4800;
const EXIT_DURATION = { play: 760, reduced: 240 } as const;

type Mode = "play" | "reduced";

/**
 * Deterministic snow so server and client render identical markup. Values are
 * derived from the index, not Math.random().
 */
const FLAKES = Array.from({ length: 72 }, (_, i) => {
  const r = (n: number) => {
    const x = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  return {
    left: `${(r(1) * 100).toFixed(2)}%`,
    size: `${(2 + r(2) * 3.5).toFixed(1)}px`,
    opacity: (0.45 + r(3) * 0.5).toFixed(2),
    duration: `${(7 + r(4) * 7).toFixed(1)}s`,
    delay: `${(-r(5) * 14).toFixed(1)}s`,
    drift: `${((r(6) - 0.5) * 60).toFixed(0)}px`,
    y: `${(r(7) * 100).toFixed(1)}%`,
  };
});

/**
 * Opening brand reveal: navy ground, falling snow, the delivery logo, a light
 * sweep, the wordmark, then the overlay opens onto the app underneath.
 *
 * Rendered on the server and shown from first paint; CSS keyframes drive the
 * reveal so it never waits for hydration. React only decides when to leave.
 * The app keeps loading underneath the whole time. Plays once per session and
 * never on client-side navigation (the root layout stays mounted).
 */
export function IntroReveal() {
  const [phase, setPhase] = useState<"showing" | "leaving" | "done">("showing");
  const isVillage = useRouterState({ select: (s) => normalizePath(s.location.pathname) === "/village" });
  const sceneReady = useVillageStore((s) => s.sceneReady);
  const [mode, setMode] = useState<Mode | null>(null);
  const [minElapsed, setMinElapsed] = useState(false);
  const [capped, setCapped] = useState(false);

  // Read the decision made by the <head> gate script.
  useEffect(() => {
    const flag = document.documentElement.dataset.intro;
    if (flag !== "play" && flag !== "reduced") {
      setPhase("done");
      return;
    }
    setMode(flag);
    const now = performance.now();
    const minTimer = window.setTimeout(() => setMinElapsed(true), Math.max(0, MIN_VISIBLE[flag] - now));
    const capTimer = window.setTimeout(() => setCapped(true), Math.max(0, MAX_VISIBLE - now));
    return () => {
      window.clearTimeout(minTimer);
      window.clearTimeout(capTimer);
    };
  }, []);

  // Leave once the reveal has had its moment and the destination is ready.
  const ready = !isVillage || sceneReady;
  useEffect(() => {
    if (phase !== "showing" || !mode) return;
    if ((minElapsed && ready) || capped) setPhase("leaving");
  }, [phase, mode, minElapsed, ready, capped]);

  // Any click or key skips straight to the app.
  useEffect(() => {
    if (phase !== "showing" || !mode) return;
    const skip = () => setPhase("leaving");
    window.addEventListener("pointerdown", skip, { once: true });
    window.addEventListener("keydown", skip, { once: true });
    return () => {
      window.removeEventListener("pointerdown", skip);
      window.removeEventListener("keydown", skip);
    };
  }, [phase, mode]);

  useEffect(() => {
    if (phase !== "leaving" || !mode) return;
    try {
      sessionStorage.setItem(INTRO_SEEN_KEY, "1");
    } catch {
      // Storage can be unavailable (private mode); the intro then plays again next load.
    }
    const timer = window.setTimeout(() => {
      setPhase("done");
      document.documentElement.dataset.intro = "skip";
    }, EXIT_DURATION[mode]);
    return () => window.clearTimeout(timer);
  }, [phase, mode]);

  if (phase === "done") return null;

  return (
    <div className="intro-overlay" data-phase={phase} aria-hidden="true">
      <div className="intro-snow">
        {FLAKES.map((f, i) => (
          <span
            key={i}
            style={
              {
                left: f.left,
                width: f.size,
                height: f.size,
                opacity: f.opacity,
                animationDuration: f.duration,
                animationDelay: f.delay,
                "--drift": f.drift,
                "--y": f.y,
              } as CSSProperties
            }
          />
        ))}
      </div>

      <div className="intro-stage">
        <div className="intro-emblem">
          <img
            src={BRAND.emblem}
            width={BRAND.size.emblem[0]}
            height={BRAND.size.emblem[1]}
            alt=""
            decoding="async"
            fetchPriority="high"
            // Same CORS mode as the mask-image request below, so the browser
            // fetches the emblem once instead of twice.
            crossOrigin="anonymous"
          />
          {/* Icy light sweep, masked to the artwork so only the logo catches it */}
          <span
            className="intro-sweep"
            style={{ maskImage: `url(${BRAND.emblem})`, WebkitMaskImage: `url(${BRAND.emblem})` }}
          />
        </div>
        <img
          className="intro-wordmark"
          src={BRAND.wordmark}
          width={BRAND.size.wordmark[0]}
          height={BRAND.size.wordmark[1]}
          alt=""
          decoding="async"
        />
        <p className="intro-tagline">Winter relief, delivered where it is needed</p>
      </div>
    </div>
  );
}
