import { OG_SIZE } from "@/lib/og/card";
import { logCard } from "@/lib/log/og";

/** The log's link preview: its name and what it is. */

export const dynamic = "force-static";
export const alt = "Log — Avi Yadava's notes, half-finished thinking and pictures, in one column";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return logCard({ title: "Log", dek: "Notes, half-finished thinking and pictures, in one column.", path: "/log" });
}
