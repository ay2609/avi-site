"use client";

import { type CSSProperties, useEffect, useRef } from "react";

import { getTheme, onTheme } from "@/lib/theme/light";

import { ASCII_FIELDS, ASCII_RAMPS, ASCII_TINTS, type AsciiFieldId } from "./fields";

interface AsciiPanelProps {
  field: AsciiFieldId;
  /** Refresh rate. Well below display refresh; the globe needs the frames. */
  fps?: number;
  className?: string;
  /** The fewest rows the grid may have; a thin strip asks for fewer than the default. */
  minRows?: number;
  /** Overrides for the text (font size, line height, colour) — inline, so they win. */
  style?: CSSProperties;
}

/**
 * Renders a field as ASCII that fills whatever box it is given. The character
 * grid is derived from the measured cell size, so the art bleeds to the edges
 * of its section instead of sitting inside one at a fixed size.
 *
 * A field with a tint is coloured cell by cell: the tint is painted once per
 * grid into a one-pixel-per-cell image behind the text, clipped to the glyphs
 * (`background-clip: text`), so the frames stay plain text. It is painted
 * again when the theme flips, since tints carry their own light-mode colours.
 */
export default function AsciiPanel({
  field,
  fps = 18,
  className = "",
  minRows = 4,
  style,
}: AsciiPanelProps) {
  const preRef = useRef<HTMLPreElement | null>(null);

  useEffect(() => {
    const el = preRef.current;
    if (!el) return;

    const fn = ASCII_FIELDS[field];
    const ramp = ASCII_RAMPS[field];
    const tint = ASCII_TINTS[field];
    const maxIndex = ramp.length - 1;
    const frameInterval = 1000 / fps;

    let cols = 0;
    let rows = 0;
    let scaleX = 1;
    let scaleY = 1;
    let line: string[] = [];
    let out: string[] = [];
    let lineHeight = 0;

    /**
     * Measure a real glyph rather than assuming an aspect ratio: the ratio
     * differs per font and is what keeps a circle circular.
     */
    const measure = (): boolean => {
      const probe = document.createElement("span");
      probe.textContent = "0".repeat(40);
      probe.style.position = "absolute";
      probe.style.visibility = "hidden";
      probe.style.whiteSpace = "pre";
      el.appendChild(probe);
      const charWidth = probe.getBoundingClientRect().width / 40;
      probe.remove();

      const styles = getComputedStyle(el);
      lineHeight = parseFloat(styles.lineHeight) || parseFloat(styles.fontSize) * 1.15;
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (!charWidth || !lineHeight || !width || !height) return false;

      const nextCols = Math.max(8, Math.floor(width / charWidth));
      const nextRows = Math.max(minRows, Math.floor(height / lineHeight));
      if (nextCols === cols && nextRows === rows) return false;

      cols = nextCols;
      rows = nextRows;

      // Hand the field a square coordinate space so circles stay circular.
      const visualWidth = cols * charWidth;
      const visualHeight = rows * lineHeight;
      const shorter = Math.min(visualWidth, visualHeight);
      scaleX = visualWidth / shorter;
      scaleY = visualHeight / shorter;

      line = new Array(cols);
      out = new Array(rows);
      if (tint) paintTint();
      return true;
    };

    // Cell → field coordinates (the square inscribed in the grid).
    const u = (x: number) => (x / (cols - 1) - 0.5) * scaleX + 0.5;
    const v = (y: number) => (y / (rows - 1) - 0.5) * scaleY + 0.5;

    const paintTint = () => {
      if (!tint || !cols || !rows) return;
      const theme = getTheme();
      const canvas = document.createElement("canvas");
      canvas.width = cols;
      canvas.height = rows;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const img = ctx.createImageData(cols, rows);
      for (let y = 0; y < rows; y += 1) {
        for (let x = 0; x < cols; x += 1) {
          const rgb = tint(u(x), v(y), theme);
          if (!rgb) continue;
          const i = (y * cols + x) * 4;
          img.data[i] = rgb[0];
          img.data[i + 1] = rgb[1];
          img.data[i + 2] = rgb[2];
          img.data[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      // `ch` is the monospace advance, so the image stays on the glyphs even if the font
      // swaps in after measuring; pixelated keeps one flat colour per character.
      el.style.setProperty("background-image", `url(${canvas.toDataURL()})`);
      el.style.setProperty("background-size", `${cols}ch ${rows * lineHeight}px`);
      el.style.setProperty("background-repeat", "no-repeat");
      el.style.setProperty("image-rendering", "pixelated");
      el.style.setProperty("-webkit-background-clip", "text");
      el.style.setProperty("background-clip", "text");
      el.style.setProperty("color", "transparent");
    };

    const draw = (seconds: number) => {
      if (!cols || !rows) return;
      for (let y = 0; y < rows; y += 1) {
        const vy = v(y);
        for (let x = 0; x < cols; x += 1) {
          const value = fn(u(x), vy, seconds);
          const clamped = value < 0 ? 0 : value > 1 ? 1 : value;
          line[x] = ramp[Math.round(clamped * maxIndex)];
        }
        out[y] = line.join("");
      }
      el.textContent = out.join("\n");
    };

    measure();

    let lastSeconds = 0;

    const resizeObserver = new ResizeObserver(() => {
      if (measure()) draw(lastSeconds);
    });
    resizeObserver.observe(el);
    const offTheme = tint ? onTheme(paintTint) : () => {};

    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    if (reduceMotion) {
      draw(0);
      return () => {
        resizeObserver.disconnect();
        offTheme();
      };
    }

    let raf = 0;
    let lastFrame = 0;
    const start = performance.now();
    // Off screen, or on a page layer another article has landed over: nobody sees it, so it skips the work too.
    let onScreen = true;
    const io = new IntersectionObserver(([e]) => (onScreen = e.isIntersecting));
    io.observe(el);
    const layer = el.closest<HTMLElement>("[data-layer]");

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - lastFrame < frameInterval) return;
      if (!onScreen || layer?.dataset.covered === "true") return;
      // Hidden (e.g. the stage's backdrop while no article is open): skip the work.
      if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true, opacityProperty: true, checkVisibilityCSS: true })) return;
      lastFrame = now;
      lastSeconds = (now - start) * 0.001;
      draw(lastSeconds);
    };

    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      resizeObserver.disconnect();
      offTheme();
    };
  }, [field, fps, minRows]);

  return (
    <pre
      ref={preRef}
      aria-hidden="true"
      className={`font-ascii-ui block h-full w-full select-none overflow-hidden whitespace-pre text-[10px] leading-[1.15] text-ascii ${className}`}
      style={style}
    />
  );
}
