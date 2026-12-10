"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps, MouseEvent } from "react";

import { swipe, type SwipeDirection } from "@/lib/stage/swipe";

type SwipeLinkProps = Omit<ComponentProps<typeof Link>, "href"> & {
  href: string;
  /** Which way the page slides: forward carries the current page off to the left, back brings the last one in from it. */
  direction: SwipeDirection;
};

/**
 * A real link between the front page and the log whose plain click plays the side-swipe (lib/stage/swipe.ts).
 * Before the page's script has started it's an ordinary link; ⌘, Ctrl, Shift, Alt and middle clicks stay the
 * browser's, so a new tab opens as it would anywhere else.
 */
export default function SwipeLink({ href, direction, onClick, ...rest }: SwipeLinkProps) {
  const router = useRouter();
  return (
    <Link
      href={href}
      {...rest}
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(e);
        if (e.defaultPrevented) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        swipe(router, href, direction);
      }}
    />
  );
}
