/**
 * The side-swipe between the front page and the log (Dec 10).
 *
 * The two are different layouts, so a click between them used to cut. Here the browser's own View Transitions
 * snapshot the old page, the router renders the new one, and CSS (globals.css, `.swipe-forward` / `.swipe-back`
 * on <html>) slides the two whole pages across together on the site's curve: forward carries the front page off
 * to the left and the log in from the right, back is the mirror. Nothing else on the site uses a view transition,
 * so nothing else changes.
 *
 * A browser without the API, or a reader who asked for reduced motion, just navigates. So does anything that
 * isn't a plain click (see `SwipeLink`). It stays clear of motion.ts so the log's pages don't load GSAP.
 */

/** The word on the front page's link into the log. The log's own header says "Log" too. */
export const LOG_WORD = "Log";

export type SwipeDirection = "forward" | "back";

/** What `swipe` needs of Next's router. */
interface Pusher {
  push(href: string): void;
}

/** How long the old page waits for the new one before the slide goes ahead anyway, in ms. */
const GIVE_UP = 1200;

/** The swipe in flight: the path it's heading for, and what lets the transition go on once that has rendered. */
let pending: { path: string; resolve: () => void } | null = null;

const pathOf = (href: string) => new URL(href, window.location.href).pathname.replace(/(.)\/$/, "$1");

/**
 * Called by `SwipeLanded` in each layout when a route has rendered. The swipe in flight takes its new snapshot
 * once the path it asked for is the one on screen.
 */
export function landed(pathname: string): void {
  if (pending && pathOf(pathname) === pending.path) pending.resolve();
}

/** Go to `href` with the page sliding away in `direction`; a plain `router.push` where it can't. */
export function swipe(router: Pusher, href: string, direction: SwipeDirection): void {
  const doc = document as Document & { startViewTransition?: (update: () => Promise<void>) => ViewTransition };
  if (!doc.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    router.push(href);
    return;
  }
  // One swipe at a time: a second click while the first is under way does nothing.
  if (pending) return;
  const root = document.documentElement;
  const cls = `swipe-${direction}`;
  root.classList.add(cls);
  const transition = doc.startViewTransition(
    () =>
      new Promise<void>((resolve) => {
        const done = () => {
          window.clearTimeout(timer);
          resolve();
        };
        const timer = window.setTimeout(done, GIVE_UP);
        pending = { path: pathOf(href), resolve: done };
        router.push(href);
      }),
  );
  const end = () => {
    pending = null;
    root.classList.remove(cls);
  };
  transition.finished.then(end, end);
}
