import Link from "next/link";

import { LABEL } from "@/components/furniture";
import { formatDate, type PostMeta } from "@/lib/log/format";

/**
 * One post as the log sets it: date label, title, dek, then the body. The
 * index stacks several (each date and title a link to its own page, `link`);
 * a permalink shows one, with its title as the page's heading. The editor's
 * preview renders this same component, so it takes the body already as HTML
 * (renderMarkdown) and touches no files. `.log-prose` styles the body.
 */
export default function Post({
  slug,
  meta,
  html,
  link = false,
}: {
  slug: string;
  meta: PostMeta;
  html: string;
  link?: boolean;
}) {
  const href = `/log/${slug}`;
  const Title = link ? "h2" : "h1";
  const date = <time dateTime={meta.date}>{formatDate(meta.date)}</time>;
  return (
    <article className="log-post">
      <header>
        <p className={LABEL}>
          {link ? (
            <Link href={href} className="transition-colors hover:text-bone">
              {date}
            </Link>
          ) : (
            date
          )}
        </p>
        <Title className="log-title font-serif-ui">
          {link ? (
            <Link href={href} className="transition-colors hover:text-dim">
              {meta.title}
            </Link>
          ) : (
            meta.title
          )}
        </Title>
        {meta.dek && <p className="log-dek font-text-ui">{meta.dek}</p>}
      </header>
      <div className="log-prose" dangerouslySetInnerHTML={{ __html: html }} />
    </article>
  );
}
