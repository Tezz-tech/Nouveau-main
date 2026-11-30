import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const axeSource = require('axe-core').source;

/**
 * Automated accessibility check of rendered HTML with axe-core, in jsdom. It finds missing labels,
 * unnamed buttons and links, bad ARIA, duplicate ids, broken lists and tables, and images without
 * text. It cannot judge colour contrast (jsdom has no layout; contrast is checked separately from
 * the design tokens) or whether a screen makes sense with a screen reader, so it does not replace
 * trying the app with the keyboard.
 *
 * Page-level rules are off because we check one screen's contents, not a whole document.
 * @param {string} html
 * @returns {Promise<{id: string, impact: string, help: string, nodes: string[]}[]>}
 */
export async function axeViolations(html) {
  const dom = new JSDOM(
    `<!doctype html><html lang="en"><head><title>Nouveau</title></head><body><main>${html}</main></body></html>`,
    {
      runScripts: 'outside-only',
    },
  );
  dom.window.eval(axeSource);
  const result = await dom.window.axe.run(dom.window.document.body, {
    rules: {
      'color-contrast': { enabled: false },
      region: { enabled: false },
      'landmark-one-main': { enabled: false },
      'page-has-heading-one': { enabled: false },
      'landmark-no-duplicate-main': { enabled: false },
    },
  });
  dom.window.close();
  return result.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.slice(0, 3).map((n) => n.html.slice(0, 140)),
  }));
}

/** Collects what each smoke test renders, so one final test can check them all. */
export function createRecorder() {
  const seen = new Map();
  return {
    note(name, html) {
      seen.set(name, html);
    },
    async violations() {
      const out = [];
      for (const [name, html] of seen)
        for (const v of await axeViolations(html)) out.push({ screen: name, ...v });
      return out;
    },
    count: () => seen.size,
  };
}
