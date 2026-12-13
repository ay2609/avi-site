import type { AsciiFieldId } from "@/lib/ascii/fields";

/**
 * The expandable articles. Each has a slot in the newspaper, a document-level
 * layer that carries its art, a route, and the copy the stage shows around it.
 */
export type ArticleId = "globe" | "watch" | "player" | "drone" | "fractals" | "attractors" | "outbox" | "camera";

export interface Article {
  id: ArticleId;
  route: string;
  /** Width / height of its box, on the page and on the stage. */
  aspect: number;
  /** Bottom band, right: how to work the art (Esc is the button in the top band). */
  controls: string;
  /** The same, for a touch screen, short enough for a phone's band. */
  touch: string;
  /** Bottom band, left, very small: whose data the art is drawn from. */
  credit?: string;
  /** A near-invisible animated ASCII field behind the whole stage. */
  backdrop?: AsciiFieldId;
  /** `<title>` when open. */
  title: string;
  /** It has words to read beside the art: on a phone the art goes to the top and the words fill the rest. */
  reads?: boolean;
  /** Room kept under the box on a wide screen for what sits below the art, px. */
  foot?: number;
  /**
   * Its art is drawn on a canvas, so it flies scaled: placed at its stage size from the first frame, so the canvas
   * is sized once and keeps drawing. Art laid out in the page (photos, words, SVG) flies at its real size instead,
   * so its layout moves with the box.
   */
  scales?: boolean;
  /**
   * Opens by the sweep (Dec 12, from the /redesign draft): the box the art sits in on the page becomes the stage's
   * square, the words beside it slide out past its edge, and the stage's margins slide in from their sides and corners
   * to meet it, carrying its rules. The stage around it stays bare: no side fields (and the globe has no backdrop,
   * nor a hover ring on the page, since Dec 12).
   */
  sweep?: boolean;
}

export const ARTICLES: Record<ArticleId, Article> = {
  globe: {
    id: "globe",
    route: "/globe",
    aspect: 1,
    controls: "Click to leave a mark", // the guestbook's one word (Dec 12); the wheel still bends it, unsaid
    touch: "Tap to leave a mark · Drag to turn",
    credit: "Cables: TeleGeography, CC BY-SA · Towers: OpenCelliD, CC BY-SA 4.0",
    title: "Globe — Avi Yadava",
    scales: true,
    sweep: true,
  },
  watch: {
    id: "watch",
    route: "/watch",
    aspect: 4 / 3,
    controls: "Scroll to walk through",
    touch: "Swipe up to walk through",
    title: "Custom Digital Watch — Avi Yadava",
    reads: true,
    scales: true,
  },
  player: {
    id: "player",
    route: "/player",
    aspect: 4 / 3,
    controls: "Scroll to walk through",
    touch: "Swipe up to walk through",
    title: "Tiny Music Player — Avi Yadava",
    reads: true,
    scales: true,
  },
  drone: {
    id: "drone",
    route: "/drone",
    aspect: 4 / 3,
    controls: "Scroll to walk through",
    touch: "Swipe up to walk through",
    title: "Classroom Drone — Avi Yadava",
    reads: true,
    scales: true,
  },
  fractals: {
    id: "fractals",
    route: "/fractals",
    aspect: 1,
    controls: "Scroll to walk through · Drag to explore",
    touch: "Swipe up · Tap for next",
    title: "Fractals — Avi Yadava",
    reads: true,
    foot: 136,
    scales: true,
  },
  attractors: {
    id: "attractors",
    route: "/attractors",
    aspect: 1,
    controls: "Scroll to walk through · Drag to explore",
    touch: "Swipe up · Tap for next",
    title: "Chaotic Attractors — Avi Yadava",
    reads: true,
    foot: 136,
    scales: true,
  },
  outbox: {
    id: "outbox",
    route: "/outbox",
    aspect: 4 / 3,
    controls: "",
    touch: "",
    title: "Agent Outbox — Avi Yadava",
    reads: true,
  },
  camera: {
    id: "camera",
    route: "/camera",
    aspect: 4 / 3,
    controls: "Scroll to walk through",
    touch: "Swipe up to walk through",
    title: "Retro CCD Camera — Avi Yadava",
    reads: true,
  },
};

export const ARTICLE_IDS = Object.keys(ARTICLES) as ArticleId[];

export function articleForPath(pathname: string): ArticleId | null {
  return ARTICLE_IDS.find((id) => ARTICLES[id].route === pathname) ?? null;
}
