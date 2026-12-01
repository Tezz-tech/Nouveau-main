// Prints the current 6-digit sign-in code for the demo admin (admin@nouveau.local), whose two-step
// secret is fixed in the demo so nobody has to set up an authenticator app on stage.
//   npm run demo:code
// Add the same secret to a phone authenticator (manual key entry) if you prefer:
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
import { createRequire } from 'node:module';
const { generateSync } = createRequire(new URL('../server/package.json', import.meta.url))(
  'otplib',
);
const left = 30 - (Math.floor(Date.now() / 1000) % 30);
console.log(`Admin sign-in code: ${generateSync({ secret: SECRET })}   (changes in ${left}s)`);
console.log(`Authenticator secret (manual entry): ${SECRET}`);
