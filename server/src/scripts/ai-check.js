// Makes one real Gemini call to confirm the key and model work, and prints what it answered and
// what it cost. Usage: npm run ai:check -w server   (needs GEMINI_API_KEY in server/.env)
import { env } from '../config/env.js';
import { createGemini, verdictSchema } from '../services/ai.js';
import { DEFAULTS } from '../services/settings.js';

if (!env.GEMINI_API_KEY) {
  console.error('Set GEMINI_API_KEY in server/.env first (and AI_MODE=live to use it in the app).');
  process.exit(1);
}
const gemini = createGemini({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL });
const started = Date.now();
try {
  const out = await gemini.call({
    system:
      'You review trade signals for a rules-based system. Decide take, reduce or skip, with a short reason. Answer only with JSON matching the schema.',
    prompt:
      '<signal>{"direction":"buy","symbol":"XAUUSD","timeframe":"H1","met":["EMA 20 above EMA 50","Price pulled back to EMA 20"]}</signal>\n<recent_closes_oldest_first>[2001,2003,2005,2004,2002,2003,2006]</recent_closes_oldest_first>\n<scheduled_events>[]</scheduled_events>',
    schema: verdictSchema,
  });
  const verdict = verdictSchema.parse(JSON.parse(out.text));
  const cost =
    (out.usage.prompt / 1e6) * DEFAULTS.aiPriceInPerMillionUsd +
    (out.usage.output / 1e6) * DEFAULTS.aiPriceOutPerMillionUsd;
  console.log(`OK: ${env.GEMINI_MODEL} answered in ${Date.now() - started} ms.`);
  console.log('Decision:', JSON.stringify(verdict));
  console.log(
    `Tokens in/out: ${out.usage.prompt}/${out.usage.output}. Estimated cost with the placeholder prices: $${cost.toFixed(5)}.`,
  );
} catch (err) {
  console.error(`FAILED (${env.GEMINI_MODEL}): ${err.message}`);
  console.error(
    'Common causes: the key is wrong or has no access to this model (set GEMINI_MODEL), or the network blocks the request.',
  );
  process.exit(1);
}
