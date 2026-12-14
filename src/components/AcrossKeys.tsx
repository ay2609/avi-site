"use client";

import { usePathname, useRouter } from "next/navigation";

import { swipe } from "@/lib/stage/swipe";
import { useTypedWord } from "@/lib/typed-word";

/**
 * The log's and the pictures' ways to each other, as hidden as the front page's ways into them (BlogKeys): on the
 * log, type the letters p i c s; on the pictures, b l o g. The page slides across as it does from the front page.
 * Not in the editors, where letters typed outside the writing are still the writer's. It renders nothing.
 */
export default function AcrossKeys() {
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const writing = /\/write\/?$/.test(pathname);
  const pics = pathname === "/pics" || pathname.startsWith("/pics/");
  useTypedWord("pics", () => {
    if (!writing && !pics) swipe(router, "/pics", "forward");
  });
  useTypedWord("blog", () => {
    if (!writing && pics) swipe(router, "/log", "forward");
  });
  return null;
}
