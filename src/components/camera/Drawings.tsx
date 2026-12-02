"use client";

import { type PointerEvent as RPointerEvent, useState } from "react";

import Marks, { type MarkItem, MARK, MARK_SMALL } from "@/components/camera/Marks";

/**
 * The camera's three drawings, one per chapter (Composite, Capture, Power), in the site's inks only. Each is laid out
 * in the pixels of its own box (W × H), so the type stays the size it is everywhere else, and each chooses between a
 * wide arrangement (a phone's box) and a tall one (the stage beside the words). They're separable: take the three
 * chapters out of src/lib/camera/chapters.ts and delete this file.
 */

export interface DrawingProps {
  W: number;
  H: number;
  compact: boolean;
  pointed: string | null;
  point: (ref: string, on: boolean) => void;
}

const MONO = "font-mono-ui uppercase";

/** A small mono label in the figure. */
const TAG = `${MONO} fill-dim text-[10px]`;
const wideBox = (W: number, H: number) => W >= 1.2 * H;

// --- Composite: one scan line as a voltage ---------------------------------------------------------------------------

/** The picture's size in its own units, and what's in it: brightness 0–1 (bright = bone on the dark page). */
const PIC = { w: 64, h: 48 } as const;
type Shape = { l: number } & ({ r: [number, number, number, number] } | { c: [number, number, number] });
const SCENE: Shape[] = [
  { l: 0.3, r: [0, 0, 64, 30] }, // sky
  { l: 0.12, r: [0, 30, 64, 18] }, // ground
  { l: 0.06, r: [9, 15, 18, 21] }, // a dark building
  { l: 0.7, r: [13, 20, 4, 6] }, // its windows
  { l: 0.7, r: [19, 20, 4, 6] },
  { l: 0.7, c: [46, 12, 7] }, // the sun
];
function luma(x: number, y: number): number {
  for (let i = SCENE.length - 1; i >= 0; i--) {
    const s = SCENE[i];
    if ("r" in s) {
      const [rx, ry, rw, rh] = s.r;
      if (x >= rx && x < rx + rw && y >= ry && y < ry + rh) return s.l;
    } else {
      const [cx, cy, r] = s.c;
      if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) return s.l;
    }
  }
  return 0.3;
}

/** NTSC line timing, µs. */
const LINE = 63.556;
const VIDEO_AT = 10.9;
const VIDEO_LEN = LINE - VIDEO_AT;
const SUBCARRIER = 3.579545; // MHz

export function Composite({ W, H, compact, pointed, point }: DrawingProps) {
  const [line, setLine] = useState(15);
  const wide = wideBox(W, H);
  const colW = wide ? W : Math.min(W, 400);
  const ox = wide ? 0 : (W - colW) / 2;
  const m = ox;
  const pw = wide ? Math.min(0.3 * W, 130) : colW - 30;
  const ph = pw * 0.75;
  const lab = 18;
  const gap = wide ? 0 : 44;
  const plotH = wide ? Math.min(H - lab - 34, 200) : Math.min(260, Math.max(150, H - lab - ph - gap - 80));
  const contentH = wide ? Math.max(ph + lab, plotH + lab + 20) : lab + ph + gap + plotH + 22;
  const oy = Math.max(0, (H - contentH) / 2);
  const px = wide ? m : m + 30;
  const py = oy + lab;
  const x0 = wide ? px + pw + 38 : m + 30;
  const y0 = wide ? oy + lab : py + ph + gap;
  const w = wide ? W - x0 - 4 : pw;
  const h = plotH;
  const X = (t: number) => x0 + (t / LINE) * w;
  const Y = (v: number) => y0 + (h * (100 - v)) / 140;
  const s = pw / PIC.w;

  // The line, as a path: front porch, sync, breezeway, burst, back porch, then the picture's brightness.
  const pts: [number, number][] = [[0, 0], [1.5, 0], [1.7, -40], [6.0, -40], [6.2, 0], [7.5, 0]];
  for (let t = 7.5; t <= 10.0; t += 0.02) pts.push([t, 20 * Math.sin((t - 7.5) * 2 * Math.PI * SUBCARRIER)]);
  pts.push([10.0, 0], [VIDEO_AT, 0]);
  const N = 160;
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    pts.push([VIDEO_AT + u * VIDEO_LEN, 7.5 + 92.5 * luma(u * (PIC.w - 0.001), line + 0.5)]);
  }
  const d = pts.map(([t, v], i) => `${i ? "L" : "M"}${X(t).toFixed(1)},${Y(v).toFixed(1)}`).join(" ");

  const pick = (e: RPointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setLine(Math.min(PIC.h - 1, Math.max(0, Math.floor(((e.clientY - r.top) / r.height) * PIC.h))));
  };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      setLine((l) => Math.min(PIC.h - 1, Math.max(0, l + (e.key === "ArrowUp" ? -1 : 1))));
      e.preventDefault();
    } else if (e.key === "Home" || e.key === "End") {
      setLine(e.key === "Home" ? 0 : PIC.h - 1);
      e.preventDefault();
    }
  };

  const size = compact ? MARK_SMALL : MARK;
  const vAt = 7.5 + 92.5 * luma(0.5 * PIC.w, line + 0.5);
  const sy = Y(-40);
  const items: MarkItem[] = [
    { ref: "sync", n: 1, ax: X(3.85), ay: sy, tx: X(3.85) + 10, ty: Math.min(sy + 30, H - size) },
    { ref: "burst", n: 2, ax: X(8.75), ay: Y(20), tx: X(8.75) + 6, ty: Math.max(Y(20) - 32, size) },
    { ref: "video", n: 3, ax: X(40), ay: Y(7.5 + 92.5 * luma((40 - VIDEO_AT) / VIDEO_LEN * PIC.w, line + 0.5)), tx: X(40), ty: Math.max(Y(vAt) - 38, size) },
  ];

  return (
    <div className="relative" style={{ width: W, height: H }}>
      <svg width={W} height={H} className="absolute inset-0 overflow-visible" role="img" aria-label="One scan line of the picture, drawn as a voltage over time">
        <text x={px} y={py - 6} className={TAG} style={{ letterSpacing: "0.12em" }}>{wide ? "Line" : "Picture · line"} {line + 1}</text>
        <g transform={`translate(${px},${py}) scale(${s})`}>
          {SCENE.map((sh, i) =>
            "r" in sh ? (
              <rect key={i} x={sh.r[0]} y={sh.r[1]} width={sh.r[2]} height={sh.r[3]} className="cam-lum" style={{ ["--l" as string]: sh.l }} />
            ) : (
              <circle key={i} cx={sh.c[0]} cy={sh.c[1]} r={sh.c[2]} className="cam-lum" style={{ ["--l" as string]: sh.l }} />
            )
          )}
          <rect width={PIC.w} height={PIC.h} fill="none" className="stroke-rule" vectorEffect="non-scaling-stroke" />
          {/* the line being read: always brighter than anything in the picture */}
          <rect x={0} y={line} width={PIC.w} height={1} className="fill-bone" />
        </g>
        {/* ticks beside the picture mark the line even where the picture is bright */}
        <path d={`M${px - 6},${py + (line + 0.5) * s} h4 M${px + pw + 2},${py + (line + 0.5) * s} h4`} className="stroke-bone" strokeWidth={1} />
        {/* the scrub area: move over it, drag, or press Up and Down */}
        <rect
          data-nogesture
          x={px}
          y={py}
          width={pw}
          height={ph}
          fill="transparent"
          tabIndex={0}
          role="slider"
          aria-label="Scan line"
          aria-orientation="vertical"
          aria-valuemin={1}
          aria-valuemax={PIC.h}
          aria-valuenow={line + 1}
          className="cursor-ns-resize outline-none focus-visible:stroke-bone"
          strokeWidth={1}
          style={{ touchAction: "none" }}
          onPointerMove={pick}
          onPointerDown={pick}
          onKeyDown={key}
        />

        {/* the trace: grid, then the line */}
        {[100, 0, -40].map((v) => (
          <g key={v}>
            <line x1={x0} x2={x0 + w} y1={Y(v)} y2={Y(v)} className="stroke-rule" strokeDasharray={v === 0 ? "2 3" : undefined} />
            <text x={x0 - 6} y={Y(v) + 3} textAnchor="end" className={TAG}>{v === -40 ? "−40" : v}</text>
          </g>
        ))}
        <text x={x0 - 6} y={y0 - 8} textAnchor="end" className={TAG}>IRE</text>
        <path d={d} fill="none" className="stroke-bone" strokeWidth={1.25} strokeLinejoin="round" />
        <text x={x0} y={y0 + h + 18} className={TAG} style={{ letterSpacing: "0.12em" }}>0</text>
        <text x={x0 + w} y={y0 + h + 18} textAnchor="end" className="fill-dim font-mono-ui text-[10px]" style={{ letterSpacing: "0.08em" }}>63.6 µs, one line</text>
      </svg>
      <Marks items={items} pointed={pointed} point={point} size={size} />
    </div>
  );
}

// --- Capture: two fields, one frame -------------------------------------------------------------------------------------

export function Capture({ W, H, compact, pointed, point }: DrawingProps) {
  const g = compact ? 22 : 30;
  const pw = (W - 2 * g) / 3;
  const rows = 30;
  const ph = pw * 1.05;
  const rh = ph / rows;
  const bw = pw * 0.3;
  const xa = pw * 0.14;
  const xb = xa + pw * 0.15;
  const boxH = 46;
  const arrow = 16;
  const bxW = (W - 2 * arrow) / 3;
  const contentH = 20 + ph + 54 + boxH + 30;
  const oy = Math.max(0, (H - contentH) / 2);
  const py = oy + 20;
  const by = py + ph + 54;
  const size = compact ? MARK_SMALL : MARK;

  const panel = (x: number, odd: boolean, even: boolean, cls: string, key: string) => (
    <g key={key} className={cls}>
      {Array.from({ length: rows }, (_, i) => {
        const on = i % 2 === 0 ? odd : even;
        if (!on) return null;
        return <rect key={i} x={x + (i % 2 === 0 ? xa : xb)} y={py + i * rh} width={bw} height={Math.max(1, rh * 0.8)} className="fill-bone" />;
      })}
    </g>
  );
  const xs = [0, pw + g, 2 * (pw + g)];
  const items: MarkItem[] = [
    { ref: "f1", n: 1, ax: xs[0] + pw / 2, ay: py + rh * 4, tx: xs[0] + pw / 2, ty: py - 12 - size / 2 + 4 },
    { ref: "f2", n: 2, ax: xs[1] + pw / 2, ay: py + rh * 5, tx: xs[1] + pw / 2, ty: py - 12 - size / 2 + 4 },
    { ref: "both", n: 3, ax: xs[2] + pw / 2, ay: py + rh * 6, tx: xs[2] + pw / 2, ty: py - 12 - size / 2 + 4 },
    { ref: "board", n: 4, ax: bxW + arrow + bxW / 2, ay: by + boxH, tx: bxW + arrow + bxW / 2, ty: by + boxH + 26 },
  ];
  // The first mark's stem would run along the label: move the three tiles to stand in the gap above their panels.
  items.slice(0, 3).forEach((it, i) => {
    it.tx = xs[i] + pw - size / 2 - 1;
    it.ty = py - size / 2 - 7;
  });
  const chain: [string, string][] = [["Camera", "Composite"], ["Capture board", "USB video"], ["Cubie", "V4L2"]];

  return (
    <div className="relative" style={{ width: W, height: H }}>
      <svg width={W} height={H} className="absolute inset-0 overflow-visible" role="img" aria-label="Two interlaced fields, then both together with combing, and the path from the camera to Linux">
        {["Field 1", "Field 2", "Together"].map((t, i) => (
          <text key={t} x={xs[i]} y={py - 9} className={TAG} style={{ letterSpacing: "0.12em" }}>{t}</text>
        ))}
        {xs.map((x, i) => (
          <rect key={i} x={x} y={py} width={pw} height={ph} fill="none" className="stroke-rule" />
        ))}
        {panel(xs[0], true, false, "cam-field-a", "a")}
        {panel(xs[1], false, true, "cam-field-b", "b")}
        {panel(xs[2], true, true, "", "c")}
        <text x={xs[0] + pw + g / 2} y={py + ph / 2 + 5} textAnchor="middle" className="fill-dim font-mono-ui text-[14px]">+</text>
        <text x={xs[1] + pw + g / 2} y={py + ph / 2 + 5} textAnchor="middle" className="fill-dim font-mono-ui text-[14px]">=</text>

        {chain.map(([name, part], i) => {
          const x = i * (bxW + arrow);
          return (
            <g key={name}>
              <rect x={x} y={by} width={bxW} height={boxH} fill="none" className="stroke-dim" strokeDasharray="2 3" />
              <text x={x + bxW / 2} y={by + 20} textAnchor="middle" className="fill-bone font-text-ui text-[13px]">{name}</text>
              <text x={x + bxW / 2} y={by + 35} textAnchor="middle" className={TAG}>{part}</text>
              {i < 2 && <path d={`M${x + bxW + 3},${by + boxH / 2} h${arrow - 6} m-4,-3 l4,3 l-4,3`} fill="none" className="stroke-bone" />}
            </g>
          );
        })}
      </svg>
      <Marks items={items} pointed={pointed} point={point} size={size} />
    </div>
  );
}

// --- Power: from one battery to two rails -----------------------------------------------------------------------------

const V_MIN = 10;
const V_MAX = 12.6;

export function Power({ W, H, compact, pointed, point }: DrawingProps) {
  const [tenths, setTenths] = useState(126);
  const v = tenths / 10;
  const wide = wideBox(W, H);
  const room = 58; // the slider's row at the foot
  const Hd = H - room;
  const size = compact ? MARK_SMALL : MARK;
  const mode = v > 12.05 ? "Stepping down" : v < 11.95 ? "Stepping up" : "Passing through";
  const fill = Math.min(1, Math.max(0, (v - 9) / (13 - 9)));

  /** A box with a plain name over its part and, optionally, a live line. */
  const box = (x: number, y: number, w: number, h: number, name: string, part: string, extra?: string) => (
    <g>
      <rect x={x} y={y} width={w} height={h} fill="none" className="stroke-dim" strokeDasharray="2 3" />
      <text x={x + w / 2} y={y + 19} textAnchor="middle" className="fill-bone font-text-ui text-[13px]">{name}</text>
      <text x={x + w / 2} y={y + 34} textAnchor="middle" className={TAG}>{part}</text>
      {extra && <text x={x + w / 2} y={y + 50} textAnchor="middle" className="fill-bone font-mono-ui text-[10px]">{extra}</text>}
    </g>
  );

  let body: React.ReactNode;
  let items: MarkItem[];
  if (wide) {
    const cy = Hd / 2;
    const pk = { x: 0, y: cy - 34, w: 66, h: 68 };
    const sw = { x: pk.w + 18 };
    const split = sw.x + 32;
    const top = cy - 54;
    const bot = cy + 54;
    const rx = split + 10;
    const rw = 82;
    const ox = rx + rw + 12;
    body = (
      <>
        {box(pk.x, pk.y, pk.w, pk.h, "Battery", "3S Li-ion", `${v.toFixed(1)} V`)}
        <path d={`M${pk.w},${cy} H${sw.x - 7} M${sw.x + 7},${cy - 5} L${sw.x + 17},${cy} H${split} V${top} H${rx} M${split},${cy} V${bot} H${rx}`} fill="none" className="stroke-bone" />
        <circle cx={sw.x} cy={cy} r={2.5} className="fill-bone" />
        <circle cx={sw.x + 17} cy={cy} r={2.5} className="fill-bone" />
        {box(rx, top - 22, rw, 58, "12 V regulator", "Buck-boost", mode)}
        {box(rx, bot - 22, rw, 58, "5 V regulator", "Mini560", "Stepping down")}
        <path d={`M${rx + rw},${top} H${ox - 4} M${rx + rw},${bot} H${ox - 4}`} fill="none" className="stroke-bone" />
        <text x={ox} y={top - 3} className="fill-bone font-text-ui text-[13px]">Camera</text>
        <text x={ox} y={top + 13} className="fill-bone font-mono-ui text-[11px]">12.0 V</text>
        <text x={ox} y={bot - 20} className="fill-bone font-text-ui text-[13px]">Cubie + screen</text>
        <text x={ox} y={bot - 4} className="fill-bone font-mono-ui text-[11px]">5.0 V</text>
        <text x={ox} y={bot + 14} className={TAG}>Capture board</text>
        <rect x={0} y={pk.y + pk.h + 6} width={pk.w} height={3} fill="none" className="stroke-rule" />
        <rect x={0} y={pk.y + pk.h + 6} width={pk.w * fill} height={3} className="fill-bone" />
      </>
    );
    items = [
      { ref: "pack", n: 1, ax: pk.w / 2, ay: pk.y, tx: pk.w / 2, ty: pk.y - 24 },
      { ref: "switch", n: 2, ax: sw.x + 8, ay: cy, tx: sw.x + 8, ty: cy + 26 },
      { ref: "boost", n: 3, ax: rx + rw - 10, ay: top - 22, tx: rx + rw - 10, ty: top - 40 },
      { ref: "buck", n: 4, ax: rx + rw - 10, ay: bot - 22, tx: rx + rw - 10, ty: bot - 40 },
      { ref: "usb", n: 5, ax: ox + 24, ay: bot + 18, tx: ox + 24, ty: bot + 38 },
    ];
  } else {
    const cx = W / 2;
    const bw = Math.min(150, W * 0.42);
    const lx = W * 0.25;
    const rx = W * 0.75;
    const top = 10;
    const pk = { y: top, h: 68, w: 130 };
    const swY = pk.y + pk.h + 34;
    const splitY = swY + 40;
    const regY = splitY + 34;
    const regH = 58;
    const outY = regY + regH + 36;
    const total = outY + 90;
    const oy = Math.max(0, (Hd - total) / 2);
    body = (
      <g transform={`translate(0,${oy})`}>
        {box(cx - pk.w / 2, pk.y, pk.w, pk.h, "Battery", "3S Li-ion", `${v.toFixed(1)} V`)}
        <rect x={cx - pk.w / 2} y={pk.y + pk.h + 6} width={pk.w} height={3} fill="none" className="stroke-rule" />
        <rect x={cx - pk.w / 2} y={pk.y + pk.h + 6} width={pk.w * fill} height={3} className="fill-bone" />
        <path d={`M${cx},${pk.y + pk.h + 9} V${swY - 7} M${cx - 5},${swY + 7} L${cx},${swY + 17} V${splitY} M${lx},${splitY} H${rx} M${lx},${splitY} V${regY} M${rx},${splitY} V${regY}`} fill="none" className="stroke-bone" />
        <circle cx={cx} cy={swY} r={2.5} className="fill-bone" />
        <circle cx={cx} cy={swY + 17} r={2.5} className="fill-bone" />
        {box(lx - bw / 2, regY, bw, regH, "12 V regulator", "Buck-boost", mode)}
        {box(rx - bw / 2, regY, bw, regH, "5 V regulator", "Mini560", "Stepping down")}
        <path d={`M${lx},${regY + regH} V${outY} M${rx},${regY + regH} V${outY}`} fill="none" className="stroke-bone" />
        <text x={lx} y={outY + 18} textAnchor="middle" className="fill-bone font-text-ui text-[13px]">Camera</text>
        <text x={lx} y={outY + 34} textAnchor="middle" className="fill-bone font-mono-ui text-[11px]">12.0 V</text>
        <text x={rx} y={outY + 18} textAnchor="middle" className="fill-bone font-text-ui text-[13px]">Cubie + screen</text>
        <text x={rx} y={outY + 34} textAnchor="middle" className="fill-bone font-mono-ui text-[11px]">5.0 V</text>
        <text x={rx} y={outY + 62} textAnchor="middle" className={TAG}>Capture board · USB</text>
        <path d={`M${rx},${outY + 40} V${outY + 50}`} fill="none" className="stroke-dim" />
      </g>
    );
    items = [
      { ref: "pack", n: 1, ax: cx - pk.w / 2, ay: oy + pk.y + 20, tx: cx - pk.w / 2 - 28, ty: oy + pk.y + 20 },
      { ref: "switch", n: 2, ax: cx + 8, ay: oy + swY + 8, tx: cx + 36, ty: oy + swY + 8 },
      { ref: "boost", n: 3, ax: lx - bw / 2, ay: oy + regY + 22, tx: lx - bw / 2 - 26, ty: oy + regY + 22 },
      { ref: "buck", n: 4, ax: rx + bw / 2, ay: oy + regY + 22, tx: rx + bw / 2 + 26, ty: oy + regY + 22 },
      { ref: "usb", n: 5, ax: rx + 62, ay: oy + outY + 58, tx: rx + 90, ty: oy + outY + 58 },
    ];
  }
  items = items.map((it) => {
    const mm = size / 2 + 1;
    return { ...it, tx: Math.min(Math.max(it.tx, mm), W - mm), ty: Math.min(Math.max(it.ty, mm), Hd - mm) };
  });

  return (
    <div className="relative" style={{ width: W, height: H }}>
      <svg width={W} height={Hd} className="absolute left-0 top-0 overflow-visible" role="img" aria-label="Power: the battery feeds a 12 volt buck-boost regulator for the camera and a 5 volt regulator for the computer and screen">
        {body}
      </svg>
      <div className="absolute inset-x-0 bottom-0">
        <label className={`${MONO} flex items-baseline justify-between text-[11px] tracking-[0.12em] text-dim`}>
          <span>Battery</span>
          <span className="text-bone">{v.toFixed(1)} V</span>
        </label>
        <input
          data-nogesture
          type="range"
          min={Math.round(V_MIN * 10)}
          max={Math.round(V_MAX * 10)}
          step={1}
          value={tenths}
          onChange={(e) => setTenths(Number(e.target.value))}
          aria-label="Battery voltage"
          aria-valuetext={`${v.toFixed(1)} volts`}
          className="mt-1 block h-6 w-full cursor-pointer outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-bone"
          style={{ accentColor: "var(--bone)" }}
        />
        <div className={`${TAG} flex justify-between tracking-[0.12em]`}>
          <span>10 V</span>
          <span>Illustration only</span>
          <span>12.6 V</span>
        </div>
      </div>
      <Marks items={items} pointed={pointed} point={point} size={size} />
    </div>
  );
}
