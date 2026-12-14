import "./log.css";

import type { ReactNode } from "react";

import AcrossKeys from "@/components/AcrossKeys";
import SwipeLanded from "@/components/SwipeLanded";

/**
 * The log: a place of its own beside the front page. It shares the root
 * layout (fonts, tokens, the theme set before paint) but none of the stage,
 * the globe or the newspaper — just one column of words. The editor at
 * /log/write lives here too. <SwipeLanded> tells the side-swipe from the
 * front page when this layout has rendered; <AcrossKeys> is the typed way
 * between the log and the pictures.
 */
export default function LogLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SwipeLanded />
      <AcrossKeys />
      {children}
    </>
  );
}
