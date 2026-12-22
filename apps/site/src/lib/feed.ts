// Atom feeds (RFC 4287) for the changelog and the blog, so feed readers and aggregators pick up
// new releases and posts.

export interface FeedEntry {
  /** Absolute URL of the entry's page; also its id. */
  url: string;
  title: string;
  /** "2026-12-19" */
  date: string;
  /** Rendered HTML of the entry. */
  html: string;
  summary?: string;
}

export interface Feed {
  title: string;
  subtitle?: string;
  /** Absolute URL of the page the feed mirrors. */
  link: string;
  /** Absolute URL of the feed itself. */
  self: string;
  author: string;
  entries: FeedEntry[];
}

export function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const stamp = (date: string) => `${date}T00:00:00Z`;

/** Root-relative links (`href="/guide/"`) made absolute, since feed readers show entries away from the site. */
export function absoluteLinks(html: string, base: string): string {
  return html.replace(/(href|src)="\/(?!\/)/g, `$1="${base.replace(/\/$/, '')}/`);
}

export function atomFeed(feed: Feed, now = new Date()): string {
  const entries = feed.entries.filter((e) => e.date);
  // The newest entry's date, so the feed only changes when its content does.
  const updated = entries
    .map((e) => e.date)
    .sort()
    .at(-1);
  const origin = new URL(feed.link).origin;
  const lines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    `  <id>${escapeXml(feed.self)}</id>`,
    `  <title>${escapeXml(feed.title)}</title>`,
    ...(feed.subtitle ? [`  <subtitle>${escapeXml(feed.subtitle)}</subtitle>`] : []),
    `  <link rel="alternate" type="text/html" href="${escapeXml(feed.link)}"/>`,
    `  <link rel="self" type="application/atom+xml" href="${escapeXml(feed.self)}"/>`,
    `  <updated>${updated ? stamp(updated) : now.toISOString().replace(/\.\d+Z$/, 'Z')}</updated>`,
    `  <author><name>${escapeXml(feed.author)}</name></author>`,
  ];
  for (const e of entries) {
    lines.push(
      '  <entry>',
      `    <id>${escapeXml(e.url)}</id>`,
      `    <title>${escapeXml(e.title)}</title>`,
      `    <link rel="alternate" type="text/html" href="${escapeXml(e.url)}"/>`,
      `    <updated>${stamp(e.date)}</updated>`,
      ...(e.summary ? [`    <summary>${escapeXml(e.summary)}</summary>`] : []),
      `    <content type="html">${escapeXml(absoluteLinks(e.html, origin))}</content>`,
      '  </entry>',
    );
  }
  lines.push('</feed>', '');
  return lines.join('\n');
}

export function feedResponse(xml: string): Response {
  return new Response(xml, { headers: { 'Content-Type': 'application/atom+xml; charset=utf-8' } });
}
