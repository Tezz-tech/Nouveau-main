import { FAQ } from '../../content/faq.js';

/** Native <details>: keyboard and screen-reader friendly with no JavaScript. */
export default function FaqList({ limit }) {
  return (
    <div className="divide-y divide-navy-700 border-y border-navy-700">
      {FAQ.slice(0, limit).map(({ q, a }) => (
        <details key={q} className="group py-5">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-ink-100 [&::-webkit-details-marker]:hidden">
            <span className="font-medium">{q}</span>
            <span
              aria-hidden="true"
              className="text-gold-500 transition duration-fast group-open:rotate-45"
            >
              +
            </span>
          </summary>
          <p className="mt-3 max-w-2xl leading-relaxed text-ink-400">{a}</p>
        </details>
      ))}
    </div>
  );
}
