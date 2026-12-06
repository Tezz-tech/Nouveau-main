// Creates every database index the app relies on (unique keys, lookups, and the TTL indexes that
// expire old data). Serverless instances do NOT build indexes themselves (that would slow every cold
// start), so run this once against your database after the first deploy and after any model change.
//   npm run db:indexes
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { connectMongo, disconnectMongo } from '../lib/db.js';

const modelsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../models');
for (const f of fs.readdirSync(modelsDir).filter((n) => n.endsWith('.js')))
  await import(pathToFileURL(path.join(modelsDir, f)).href);

if (!(await connectMongo())) process.exit(1);
let made = 0;
for (const model of Object.values(mongoose.models)) {
  await model.createIndexes();
  made++;
  console.log(`  ${model.modelName}`);
}
console.log(`Indexes ready for ${made} collections.`);
await disconnectMongo();
