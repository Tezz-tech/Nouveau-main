// Break (or mend) something on cue during the demo, to show what the system does.
//   npm run demo:fail -- win | loss | stopout | disconnect | reconnect | botoff [email]
// Defaults to the long-standing demo customer (investor@nouveau.local). Simulated services only.
const [action, email] = process.argv.slice(2);
if (!action) {
  console.error('Usage: npm run demo:fail -- win|loss|stopout|disconnect|reconnect|botoff [email]');
  process.exit(1);
}
const url = new URL(`http://localhost:4101/demo/${action}`);
if (email) url.searchParams.set('email', email);
const res = await fetch(url).catch(() => null);
if (!res) {
  console.error('The demo is not running (npm run demo).');
  process.exit(1);
}
const body = await res.json();
console.log(body.message);
process.exit(body.ok ? 0 : 1);
