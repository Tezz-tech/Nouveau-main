// Dependency audit for CI. Fails on any HIGH or CRITICAL advisory in production dependencies that
// is not on the reviewed list below, and fails if a reviewed entry has expired (so nothing is
// ignored forever). Moderate and low findings are printed but do not fail the build.
//
//   node scripts/audit-deps.mjs
import { spawnSync } from 'node:child_process';

/**
 * Advisories we have looked at and accepted for now. Each needs a reason and a review date.
 * All of these arrive through `metaapi.cloud-sdk`, the official MetaApi/CopyFactory client. It runs
 * on our server only (never in the browser), talks only to MetaApi, and receives no user-supplied
 * URLs, HTML or templates, which is what the listed advisories need to be exploitable. npm's
 * suggested fix is an older major version of the SDK, which is not a fix. Re-check on each SDK
 * release.
 */
const ACCEPTED = {
  'metaapi.cloud-sdk': 'MetaApi official SDK; transitive advisories below',
  'metaapi.cloud-copyfactory-sdk': 'part of the MetaApi SDK',
  'metaapi.cloud-metastats-sdk': 'part of the MetaApi SDK',
  axios: 'used by the MetaApi SDK only, with fixed MetaApi hosts (no user-supplied URLs)',
  lodash:
    'used by the MetaApi SDK only (the advisories need attacker-controlled templates or paths)',
  'crypto-js': 'used by the MetaApi SDK only; we use node:crypto for our own secrets',
  moment: 'used by the MetaApi SDK only (path traversal needs a crafted locale name)',
  'crypto-browserify': 'part of the MetaApi SDK',
};
const REVIEW_BY = '2027-03-01';

const run = spawnSync('npm', ['audit', '--omit=dev', '--json'], {
  encoding: 'utf8',
  shell: true,
  maxBuffer: 50_000_000,
});
let report;
try {
  report = JSON.parse(run.stdout);
} catch {
  console.error('Could not read the npm audit output:\n', run.stdout || run.stderr);
  process.exit(2);
}

const rows = Object.entries(report.vulnerabilities ?? {});
const bad = [];
for (const [name, v] of rows) {
  const serious = ['high', 'critical'].includes(v.severity);
  const accepted = name in ACCEPTED;
  console.log(
    `${v.severity.padEnd(9)} ${name.padEnd(30)} ${accepted ? 'accepted: ' + ACCEPTED[name] : serious ? 'NOT REVIEWED' : ''}`,
  );
  if (serious && !accepted) bad.push(name);
}
const expired = new Date() > new Date(REVIEW_BY);
if (expired)
  console.error(
    `\nThe accepted-advisory list was due for review on ${REVIEW_BY}. Review it, then move the date.`,
  );
if (bad.length) console.error(`\nUnreviewed high or critical advisories: ${bad.join(', ')}`);
console.log(
  `\n${rows.length} advisories in production dependencies; ${bad.length} unreviewed serious.`,
);
process.exit(bad.length || expired ? 1 : 0);
