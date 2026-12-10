"use client";

import { usePathname } from "next/navigation";
import { useLayoutEffect } from "react";

import { landed } from "@/lib/stage/swipe";

/**
 * Mounted once in each layout, so that a swipe knows when the page it's heading for has rendered: the effect
 * runs after the new route is in the document and before it paints, which is when the slide takes its new picture.
 */
export default function SwipeLanded() {
  const pathname = usePathname();
  useLayoutEffect(() => landed(pathname), [pathname]);
  return null;
}
