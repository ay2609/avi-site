import { outboxArt } from "@/lib/og/art";
import { articleCard, OG_SIZE } from "@/lib/og/card";

/** Agent Outbox's link preview: two drafts waiting, the dashed gate, the signed one across it. */

export const dynamic = "force-static";
export const alt = "Agent Outbox — a mass messaging system where AI agents draft personalised iMessages that send once Avi Yadava approves them with Touch ID";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return articleCard({
    label: "/Project — macOS / MCP",
    title: "Agent Outbox",
    titleSize: 120,
    dek: "A mass messaging system where Claude, or any AI agent, drafts personalised iMessages to a whole list, and sends them once I approve with Touch ID.",
    path: "/outbox",
    art: outboxArt(540, 405),
    artW: 540,
    artH: 405,
  });
}
