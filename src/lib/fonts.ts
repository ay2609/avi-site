import { IBM_Plex_Mono, Newsreader } from "next/font/google";
import localFont from "next/font/local";

/**
 * Masthead, headlines and the contact address. Titles only — too tall to read in. Roboto Serif (OFL, licence beside
 * the file) cut to one static instance: narrowest width (wdth 50), display optical size (opsz 144), Light (wght 300),
 * Latin only. Baked rather than set with font-variation-settings so every var(--font-serif) gets the same cut.
 * Declared as 400 so the log's and editor's normal-weight headings take it as it is, with nothing synthesised.
 */
export const serif = localFont({
  src: "../fonts/roboto-serif/RobotoSerif-Condensed-Light.woff2",
  display: "swap",
  weight: "400",
  variable: "--font-serif",
});

/** Body copy and captions: a text serif cut for reading news on screens. */
export const text = Newsreader({
  subsets: ["latin"],
  display: "swap",
  style: ["normal", "italic"],
  axes: ["opsz"],
  variable: "--font-text",
});

/**
 * Every label, rule-line and piece of furniture on the page: Sovereign Pressura Mono Medium (MIT, licence beside the
 * file). Its character set is small, with no arrows, middle dot, dashes, brackets or maths signs, so `monoPlex`
 * stands right behind it and draws exactly those (font-mono-ui in globals.css lists both). No metric-matched
 * fallback face: one would claim the missing characters for Arial before Plex got them.
 */
export const mono = localFont({
  src: "../fonts/pressura/Sovereign-Pressura-Mono-Medium.woff2",
  display: "swap",
  weight: "300",
  adjustFontFallback: false,
  variable: "--font-mono",
});

/** IBM Plex Mono, the labels' face before Pressura, kept for the characters Pressura doesn't have. */
export const monoPlex = IBM_Plex_Mono({
  subsets: ["latin"],
  display: "swap",
  weight: ["300"],
  variable: "--font-mono-plex",
});
