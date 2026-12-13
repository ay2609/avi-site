"use client";

import { useEffect } from "react";

/**
 * Reads what the visitor's browser says about itself once per page load and sends it to the Worker
 * (src/lib/visitors/collect.ts). Mounted in the root layout, which persists across every route, so a page load
 * counts once however far the visitor wanders. Renders nothing; the reading itself waits for a real interaction.
 */
export default function Visitors() {
  useEffect(() => {
    import("@/lib/visitors/collect").then((m) => m.collect()).catch(() => {});
  }, []);
  return null;
}
