import React, { Suspense, lazy, useSyncExternalStore } from "react";

import { VillageLoadingFallback } from "./VillageLoadingFallback";

// Three.js and the scene are loaded only in the browser: the component below
// never renders VillageCanvas during SSR (WebGL support is unknown there).
const VillageCanvas = lazy(() => import("./VillageCanvas"));

let webglSupportCache: boolean | null = null;

function detectWebGL(): boolean {
  if (webglSupportCache !== null) return webglSupportCache;
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    webglSupportCache = !!gl;
    // Release the probe context immediately.
    (gl as WebGL2RenderingContext | null)?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    webglSupportCache = false;
  }
  return webglSupportCache;
}

const noopSubscribe = () => () => {};

/** null on the server and during hydration, then the real capability. */
function useWebGLSupport(): boolean | null {
  return useSyncExternalStore(noopSubscribe, detectWebGL, () => null);
}

interface ErrorBoundaryState {
  error: Error | null;
}

class SceneErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // Keep the failure visible in the console for debugging rather than swallowing it.
    console.error("Village scene crashed:", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <VillageLoadingFallback
          error="The 3D village hit an unexpected error."
          onRetry={() => this.setState({ error: null })}
        />
      );
    }
    return this.props.children;
  }
}

export function VillageSceneLoader() {
  const webgl = useWebGLSupport();

  return (
    <div className="relative h-full w-full">
      {webgl === null ? (
        <VillageLoadingFallback />
      ) : webgl ? (
        <SceneErrorBoundary>
          <Suspense fallback={<VillageLoadingFallback />}>
            <VillageCanvas />
          </Suspense>
        </SceneErrorBoundary>
      ) : (
        <VillageLoadingFallback error="This browser or device does not support WebGL, so the 3D village cannot be displayed." />
      )}
    </div>
  );
}
