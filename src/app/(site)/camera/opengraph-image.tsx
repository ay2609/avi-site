import { cameraArt } from "@/lib/og/art";
import { articleCard, OG_SIZE } from "@/lib/og/card";

/** The Retro CCD Camera's link preview: one scan line of its video, sync pulse, colour burst and picture. */

export const dynamic = "force-static";
export const alt = "Retro CCD Camera — a handheld camera built around an analog security camera, with a small Linux computer and a live screen";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return articleCard({
    label: "/Camera — NTSC / Embedded Linux",
    title: "Retro CCD Camera",
    titleSize: 110,
    dek: "A handheld camera built around a real analog security camera, with a small Linux computer and a live screen.",
    path: "/camera",
    art: cameraArt(540, 405),
    artW: 540,
    artH: 405,
  });
}
