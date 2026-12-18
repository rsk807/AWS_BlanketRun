"use client";

import React from "react";
import { Inspector } from "./Inspector";
import { ActivityFeed } from "./ActivityFeed";
import { SceneControls } from "./SceneControls";

/**
 * HUD layout over the village canvas.
 *
 * Desktop: inspector on the right; activity and scene controls bottom-left.
 * Mobile: scene controls along the top; inspector as a bottom sheet that
 * also carries the activity list.
 */
export function VillageHudOverlay() {
  return (
    <div className="pointer-events-none absolute inset-0 z-30 p-3 sm:p-4">
      {/* Scene controls: top on mobile, bottom-left on desktop */}
      <div className="absolute inset-x-3 top-3 flex md:inset-x-auto md:bottom-4 md:left-4 md:top-auto">
        <SceneControls />
      </div>

      {/* Activity feed (desktop only) sits above the controls */}
      <div className="absolute bottom-[4.1rem] left-4 hidden lg:block">
        <ActivityFeed />
      </div>

      {/* Inspector: bottom sheet on mobile, right column on desktop */}
      <div className="absolute inset-x-3 bottom-3 flex max-h-[52%] flex-col items-stretch justify-end md:inset-x-auto md:bottom-4 md:right-4 md:top-4 md:max-h-none md:w-[320px] md:items-end md:justify-start">
        <Inspector />
      </div>
    </div>
  );
}
