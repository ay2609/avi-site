import { card, colors, label, rule, serif } from "@/lib/og/card";

/**
 * The log's link previews: the front page's card with the log's words on it —
 * "/Log" and the day, the title in sentence case (the log never shouts), the
 * dek under it. A long title is set smaller so it still wraps within the
 * column.
 */
export function logCard(opts: { title: string; dek?: string; path: string; day?: string }) {
  const n = opts.title.length;
  const size = n <= 22 ? 148 : n <= 40 ? 112 : n <= 70 ? 88 : 68;
  const dek = opts.dek && opts.dek.length > 150 ? `${opts.dek.slice(0, 149).replace(/\s+\S*$/, "")}…` : opts.dek;
  return card(
    <div style={{ display: "flex", flexDirection: "column", flex: 1, marginTop: 18, padding: "22px 24px 26px", borderTop: rule }}>
      <div style={{ ...label, display: "flex" }}>{opts.day ? `/Log — ${opts.day}` : "/Log"}</div>
      <div
        style={{
          ...serif,
          textTransform: "none",
          display: "flex",
          fontSize: size,
          lineHeight: 0.95,
          letterSpacing: "-0.02em",
          marginTop: 22,
        }}
      >
        {opts.title}
      </div>
      {dek && (
        <div style={{ display: "flex", fontFamily: "Instrument Serif", fontSize: 34, lineHeight: 1.2, color: colors.dim, marginTop: 28 }}>
          {dek}
        </div>
      )}
      <div style={{ ...label, display: "flex", marginTop: "auto", color: colors.bone }}>{`Avi Yadava — ${opts.path}`}</div>
    </div>
  );
}
