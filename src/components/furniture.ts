/** The mono label style used for every piece of furniture on the page. */
export const LABEL =
  "font-mono-ui text-[10px] uppercase tracking-[0.18em] text-dim";

/** The small type that's data, in a walkthrough: part numbers, values, the index, the way on. */
export const DATA = "font-mono-ui text-[11px] uppercase tracking-[0.12em]";

/**
 * How wide a line of the headline serif's capitals is, in em, at the tracking the
 * headlines use — most caps sit near 0.57em, with W and M much wider and I much
 * narrower. Sizes text in `cqw` to fit its container without per-word tuning.
 * (Instrument Serif's figures times 0.95: condensed Roboto Serif sets about 5% narrower.)
 */
const ADVANCE: Record<string, number> = {
  " ": 0.25,
  I: 0.28,
  J: 0.43,
  L: 0.49,
  M: 0.81,
  W: 0.86,
};

export function advance(text: string): number {
  return [...text.toUpperCase()].reduce((sum, ch) => sum + (ADVANCE[ch] ?? 0.57), 0);
}

/**
 * A hit area 44px tall around a line of 10px furniture, drawn by an empty
 * ::after so the type and the layout stay as they are. Phones need it.
 */
export const HIT =
  "relative after:absolute after:-inset-x-2 after:-inset-y-[15px] after:content-['']";

/** A walkthrough's way on: a label with a thumb's hit area. Its colour belongs to the place it's used. */
export const WAY = `${DATA} ${HIT} cursor-pointer whitespace-nowrap transition-colors`;
