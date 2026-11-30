/**
 * Re-encrypt stored secrets with the newest ENCRYPTION_KEYS version.
 *   1. Add a new key:  ENCRYPTION_KEYS="1:<old>,2:<new>"   (highest version encrypts new data)
 *   2. Deploy, so new data is written with key 2.
 *   3. node src/scripts/rotate-keys.js     (this script)
 *   4. Once it reports nothing left to rotate, remove key 1 and deploy.
 */
import { connectMongo, disconnectMongo } from '../lib/db.js';
import { reencryptAll } from '../services/keyRotation.js';

if (!(await connectMongo())) process.exit(1);
const result = await reencryptAll();
console.table(result);
await disconnectMongo();
