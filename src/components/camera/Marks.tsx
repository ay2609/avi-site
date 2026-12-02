"use client";

/**
 * The numbers pinned on a figure, in the walkthroughs' style: a small bone tile standing off its part on a stem, with
 * a 3px dot at the part. The same numbers head the lines of the chapter's key; pointing at either dims the rest.
 * Positions are in the figure's own pixels. Used by the camera's photo and its drawings.
 */

/** A tile's side on a desktop and on a phone, px. */
export const MARK = 18;
export const MARK_SMALL = 16;

export interface MarkItem {
  ref: string;
  /** Its number: the line of the key it belongs to. */
  n: number;
  /** The part, and where its number stands. */
  ax: number;
  ay: number;
  tx: number;
  ty: number;
}

/** A number, in the key and on a figure: the same little tile in both. */
export const TILE =
  "font-mono-ui flex shrink-0 items-center justify-center text-[10px] font-normal leading-none tabular-nums";

/** Stand a tile `reach` px off its part along `way`, kept inside a W × H box. */
export function standOff(
  ax: number,
  ay: number,
  way: [number, number],
  reach: number,
  W: number,
  H: number,
  size: number
): [number, number] {
  const d = Math.hypot(way[0], way[1]) || 1;
  const m = size / 2 + 1;
  return [
    Math.min(Math.max(ax + (way[0] / d) * reach, m), W - m),
    Math.min(Math.max(ay + (way[1] / d) * reach, m), H - m),
  ];
}

export default function Marks({
  items,
  pointed,
  point,
  size = MARK,
  halo = false,
}: {
  items: MarkItem[];
  pointed: string | null;
  point: (ref: string, on: boolean) => void;
  size?: number;
  /** On a photograph a stem and dot get a thin ink edge so they read on any ground. */
  halo?: boolean;
}) {
  return (
    <>
      <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
        {items.map((m) => (
          <g key={m.ref} className="cam-mark" style={{ animationDelay: `${0.35 + (m.n - 1) * 0.05}s` }}>
            {halo && (
              <line x1={m.ax} y1={m.ay} x2={m.tx} y2={m.ty} stroke="var(--ink)" strokeOpacity={0.55} strokeWidth={3} />
            )}
            <line x1={m.ax} y1={m.ay} x2={m.tx} y2={m.ty} stroke={halo ? "var(--bone)" : "var(--dim)"} strokeWidth={1} />
            <rect
              x={m.ax - 1.5}
              y={m.ay - 1.5}
              width={3}
              height={3}
              fill="var(--bone)"
              stroke={halo ? "var(--ink)" : "none"}
              strokeWidth={0.75}
            />
          </g>
        ))}
      </svg>
      {items.map((m) => (
        <button
          key={m.ref}
          type="button"
          tabIndex={-1}
          aria-hidden
          data-mark={m.ref}
          onPointerEnter={(e) => e.pointerType === "mouse" && point(m.ref, true)}
          onPointerLeave={(e) => e.pointerType === "mouse" && point(m.ref, false)}
          className={`${TILE} cam-mark absolute left-0 top-0 cursor-default ${
            pointed && pointed !== m.ref ? "border border-bone bg-ink text-bone" : "bg-bone text-ink"
          }`}
          style={{
            width: size,
            height: size,
            transform: `translate(${m.tx - size / 2}px, ${m.ty - size / 2}px)`,
            animationDelay: `${0.35 + (m.n - 1) * 0.05}s`,
          }}
        >
          {m.n}
        </button>
      ))}
    </>
  );
}
