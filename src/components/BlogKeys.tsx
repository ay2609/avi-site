"use client";

import { useRouter } from "next/navigation";

import { swipe } from "@/lib/stage/swipe";
import { useTypedWord } from "@/lib/typed-word";

/**
 * The front page's way into the log, for anyone with a keyboard: type the letters b l o g, on the front page or
 * with a project open, and the page slides away to the log as it does from the log's own way back. There's
 * nothing to see and nothing to click (a phone gets there by the address), so it renders nothing.
 *
 * The same goes for p i c s: the owner's picture diary, which nothing on the site links to (/pics).
 */
export default function BlogKeys() {
  const router = useRouter();
  useTypedWord("blog", () => swipe(router, "/log", "forward"));
  useTypedWord("pics", () => swipe(router, "/pics", "forward"));
  return null;
}
