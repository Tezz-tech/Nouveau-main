/**
 * Tiny, safe Markdown renderer for legal and policy pages: #/##/### headings, paragraphs,
 * "- " lists, **bold**, and [text](url) links. Builds React elements (never raw HTML), so content
 * edited later by a super-admin cannot inject markup or scripts.
 */
import { Link } from 'react-router-dom';

const INLINE = /(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g;

function inline(text) {
  return text.split(INLINE).map((part, i) => {
    const bold = part.match(/^\*\*(.+)\*\*$/);
    if (bold)
      return (
        <strong key={i} className="font-medium text-ink-100">
          {bold[1]}
        </strong>
      );
    const link = part.match(/^\[(.+)\]\((.+)\)$/);
    if (link) {
      const [, label, href] = link;
      if (href.startsWith('/'))
        return (
          <Link key={i} to={href} className="text-gold-400 underline underline-offset-2">
            {label}
          </Link>
        );
      if (/^(https?:|mailto:)/.test(href))
        return (
          <a
            key={i}
            href={href}
            rel="noopener noreferrer"
            className="text-gold-400 underline underline-offset-2"
          >
            {label}
          </a>
        );
      return label;
    }
    return part;
  });
}

export default function Markdown({ source }) {
  const blocks = source.trim().split(/\n{2,}/);
  return (
    <div className="space-y-4 text-ink-400 leading-relaxed">
      {blocks.map((block, i) => {
        const h = block.match(/^(#{1,3})\s+(.*)$/);
        if (h) {
          const cls = [
            '',
            'font-display text-3xl text-ink-100',
            'font-display mt-8 text-xl text-ink-100',
            'mt-6 text-base font-medium text-ink-100',
          ][h[1].length];
          const Tag = `h${h[1].length}`;
          return (
            <Tag key={i} className={cls}>
              {inline(h[2])}
            </Tag>
          );
        }
        if (block.split('\n').every((l) => l.startsWith('- '))) {
          return (
            <ul key={i} className="list-disc space-y-2 pl-5 marker:text-gold-500">
              {block.split('\n').map((l, j) => (
                <li key={j}>{inline(l.slice(2))}</li>
              ))}
            </ul>
          );
        }
        return <p key={i}>{inline(block.replace(/\n/g, ' '))}</p>;
      })}
    </div>
  );
}
