"use client";

import { useEffect, useRef } from "react";

import { createGlobe } from "./engine";

interface GlobeCanvasProps {
  /**
   * "hover" — follows the layer it sits in: on the page it turns and opens (the wheel stays the page's), open full
   * screen it takes the wheel, zoom and labels too.
   * "always" — the full-screen ways unconditionally, for a full-screen presentation.
   */
  interaction?: "hover" | "always";
}

/** The globe (lib/globe/engine.ts): one canvas and one WebGL2 context for as long as this stays mounted. */
export default function GlobeCanvas({ interaction = "hover" }: GlobeCanvasProps = {}) {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let globe: ReturnType<typeof createGlobe> | null = null;
    try {
      globe = createGlobe(host, { interaction });
    } catch {
      globe = null; // no WebGL2: the tile stays its ground colour, and still a link
    }
    return () => globe?.dispose();
  }, [interaction]);

  return (
    <div className="relative h-full w-full select-none overflow-hidden [cursor:crosshair]">
      <div ref={hostRef} className="relative h-full w-full" />
    </div>
  );
}
