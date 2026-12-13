import "./globals.css";
import type { Metadata } from "next";

import Visitors from "@/components/Visitors";
import { mono, monoPlex, serif, text } from "@/lib/fonts";
import { PREPAINT } from "@/lib/theme/prepaint";

const DESCRIPTION =
  "Computer science and robotics at the University of Maryland — embedded work, and the places where software, hardware and design meet.";

/**
 * The previews' images are files beside the routes (opengraph-image.tsx, the
 * icons in this folder); metadataBase makes their URLs absolute for the
 * sites that unfurl links.
 */
export const metadata: Metadata = {
  metadataBase: new URL("https://aviyadava.com"),
  title: "Avi Yadava",
  description: DESCRIPTION,
  openGraph: { siteName: "Avi Yadava", type: "website", url: "/", description: DESCRIPTION },
  twitter: { card: "summary_large_image" },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // Dark by default, even with no script; the prepaint script sets a reader's pick before React hydrates.
    <html
      lang="en"
      data-theme="dark"
      className={`${serif.variable} ${text.variable} ${mono.variable} ${monoPlex.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: PREPAINT }} />
      </head>
      <body className="antialiased">
        {children}
        <Visitors />
      </body>
    </html>
  );
}
