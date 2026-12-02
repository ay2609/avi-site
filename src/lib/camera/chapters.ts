import type { ArticleId } from "@/lib/stage/articles";

/**
 * The Retro CCD Camera walkthrough: seven chapters over the owner's handheld, a Samsung SCB-2000 security camera
 * feeding a small Linux computer and a 3.2" screen from one battery. The words are drafts; the owner will rewrite
 * them. Photos are shown whole, as shot (only resized, rotated by their EXIF and stripped), never cropped or filtered.
 *
 * Claim limits (see resume-update/ccd-camera-project-info.md): the battery-powered handheld works and shows a live
 * colour picture on its screen. Nothing here claims still capture, deinterlacing, battery telemetry, Wi-Fi transfer,
 * the print station, a custom PCB or a fuse, and no costs appear.
 *
 * The three drawings (Composite, Capture, Power) are separable: delete their chapters here and
 * src/components/camera/Drawings.tsx and the story is still whole.
 */

export type Figure = "clip" | "photo" | "composite" | "capture" | "power" | "pair";

/** One line of a chapter's key. `at` pins its number on a photo, as fractions of the photo; `way` is the direction its number stands off. */
export interface Callout {
  ref: string;
  name: string;
  part?: string;
  at?: [number, number];
  way?: [number, number];
}

export interface CameraChapter {
  id: string;
  headline: string;
  /** The index's entry, when the headline is too long for it. */
  index?: string;
  story: string;
  facts?: { name: string; value: string }[];
  figure: Figure;
  callouts?: Callout[];
}

/** The photos, as published (public/camera): all 3:4 portrait. */
export const PHOTO = {
  build: { src: "/camera/build.jpg", alt: "The finished handheld camera held in a hand: a black camera body with a lens, a small screen on top, a green battery and cables." },
  bare: { src: "/camera/bare.jpg", alt: "The bare Samsung SCB-2000 security camera with its lens, on a pistol grip, lying on a white table." },
  frame1: { src: "/camera/frame-1.jpg", alt: "The camera held up in front of a person in a yellow jacket; its screen shows their face live." },
  frame2: { src: "/camera/frame-2.jpg", alt: "The camera held up in front of a smiling person; its screen shows them live." },
} as const;
export const CLIP = { src: "/camera/clip.mp4", poster: "/camera/poster.jpg", ratio: 720 / 1280 } as const;

export const CHAPTERS: CameraChapter[] = [
  {
    id: "camera",
    headline: "Retro CCD Camera",
    index: "Camera",
    story:
      "A handheld camera built around a real analog security camera, so the picture keeps the look of its CCD sensor instead of a filter. It runs from a battery and shows a live colour picture on its own small screen.",
    facts: [
      { name: "Sensor", value: "1/3″ CCD · ~768 × 494" },
      { name: "Video", value: "NTSC · 59.94 fields/s" },
      { name: "Computer", value: "Radxa Cubie A7Z" },
      { name: "Screen", value: "3.2″ HDMI LCD" },
      { name: "Battery", value: "3S Li-ion" },
    ],
    figure: "clip",
  },
  {
    id: "build",
    headline: "The Build",
    index: "Build",
    story:
      "How it looks now. The camera body sends its picture out of one connector, a small computer reads it, and the screen on top shows it live, all from one battery. The computer and the capture board are tucked away and don’t show here.",
    figure: "photo",
    callouts: [
      { ref: "lens", name: "Lens", part: "C/CS mount", at: [0.253, 0.405], way: [-1, -0.35] },
      { ref: "body", name: "Camera body", part: "Samsung SCB-2000", at: [0.6, 0.53], way: [0.35, -1] },
      { ref: "bnc", name: "Video out and adapter", part: "BNC · composite", at: [0.745, 0.575], way: [1, 0.45] },
      { ref: "hdmi", name: "HDMI cables", part: "To the screen", at: [0.453, 0.19], way: [1, -0.25] },
      { ref: "screen", name: "Screen", part: "3.2″ HDMI LCD", at: [0.52, 0.36], way: [1, -0.7] },
      { ref: "battery", name: "Battery", part: "3S Li-ion", at: [0.28, 0.55], way: [-1, 0.5] },
      { ref: "regulator", name: "12 V regulator", part: "Buck-boost", at: [0.473, 0.6375], way: [-0.25, 1] },
      { ref: "switch", name: "Power switch", part: "Toggle", at: [0.667, 0.74], way: [1, 0.55] },
    ],
  },
  {
    id: "start",
    headline: "Bare Bones",
    story:
      "Where it began: just the Samsung security camera and its lens on a pistol grip, before the screen, battery and wiring went on.",
    figure: "photo",
  },
  {
    id: "composite",
    headline: "Composite",
    story:
      "The camera sends its picture down one wire as a changing voltage, a line at a time. Each line starts with a pulse that says “new line”, then a short burst that keeps colour in step, then the brightness along the picture. Pick a line to see it.",
    figure: "composite",
    callouts: [
      { ref: "sync", name: "Sync pulse", part: "−40 IRE · 4.7 µs" },
      { ref: "burst", name: "Colour burst", part: "~9 cycles · 3.58 MHz" },
      { ref: "video", name: "Picture", part: "52.6 µs of 63.6" },
    ],
  },
  {
    id: "capture",
    headline: "Capture",
    story:
      "A picture arrives as two halves: every other line first, then, a sixtieth of a second later, the lines in between. Put the halves together and anything that moved shows comb teeth. A small USB capture board turns the video into an ordinary USB camera, so Linux reads it through its standard video interface with no driver of my own.",
    figure: "capture",
    callouts: [
      { ref: "f1", name: "First half", part: "Odd lines" },
      { ref: "f2", name: "Second half", part: "1/59.94 s later" },
      { ref: "both", name: "Together", part: "Combing" },
      { ref: "board", name: "Capture board", part: "UVC → V4L2" },
    ],
  },
  {
    id: "power",
    headline: "Power",
    story:
      "One battery runs everything. The camera wants a steady 12 V, but the pack sits above and then below that as it drains, so a buck-boost regulator holds 12 V either way. A second, smaller regulator makes 5 V for the computer and screen, and the capture board takes its power from the computer over USB. Drag the battery down and watch the 12 V stay put.",
    figure: "power",
    callouts: [
      { ref: "pack", name: "Battery", part: "3S Li-ion · 12.6 V full" },
      { ref: "switch", name: "Switch", part: "Toggle" },
      { ref: "boost", name: "12 V regulator", part: "Buck-boost" },
      { ref: "buck", name: "5 V regulator", part: "Mini560" },
      { ref: "usb", name: "Capture board", part: "5 V over USB" },
    ],
  },
  {
    id: "frames",
    headline: "Hell Yeah",
    story: "Super aesthetic.",
    figure: "pair",
  },
];

export const NEXT: { id: ArticleId; name: string } = { id: "drone", name: "Classroom Drone" };
