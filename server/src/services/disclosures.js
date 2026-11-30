import { CURRENT_DISCLOSURES, DISCLOSURE_DOCS } from '@nouveau/shared/experience';
import { AppError } from '../lib/errors.js';
import { Setting } from '../models/Setting.js';
import { audit } from './audit.js';

/** Where the text of each versioned document is kept (the same place the public pages read). */
const CONTENT_KEY = { risk: 'legal.risk-disclosure', predictions: 'legal.predictions-disclaimer' };

/**
 * The version of each document people must have accepted. A super admin can publish a new one;
 * until they do, the version that shipped with the app applies.
 * @returns {Promise<Record<string, string>>}
 */
export async function currentVersions() {
  const rows = await Setting.find({ key: { $in: DISCLOSURE_DOCS.map((d) => `disclosure.${d}`) } });
  const out = { ...CURRENT_DISCLOSURES };
  for (const r of rows) out[r.key.replace('disclosure.', '')] = r.value.version;
  return out;
}

/**
 * Publish a new version. Everyone who accepted an older one is asked again before their next
 * subscription (and, for the predictions disclaimer, before they see a prediction).
 */
export async function publishDisclosure(actor, doc, { version, markdown, reason }, req) {
  if (!DISCLOSURE_DOCS.includes(doc)) throw new AppError(404, 'not_found', 'Unknown document.');
  const before = (await currentVersions())[doc];
  if (version === before)
    throw new AppError(
      409,
      'same_version',
      'Use a new version name, or nobody will be asked again.',
    );
  await Setting.updateOne(
    { key: `disclosure.${doc}` },
    { value: { version, publishedAt: new Date() }, updatedBy: actor },
    { upsert: true },
  );
  await Setting.updateOne(
    { key: CONTENT_KEY[doc] },
    { value: { markdown, updatedAt: new Date() }, updatedBy: actor },
    { upsert: true },
  );
  await audit(req, {
    actor,
    action: 'disclosure.published',
    target: { kind: 'disclosure', id: doc },
    before: { version: before },
    after: { version },
    meta: { reason, length: markdown.length },
  });
  return { doc, version };
}
