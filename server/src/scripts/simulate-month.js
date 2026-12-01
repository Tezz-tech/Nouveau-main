// Gives a demo subscriber one finished month of trades and issues the fee statement.
// Usage: npm run simulate:month -w server -- demo@nouveau.local
import { connectMongo, disconnectMongo } from '../lib/db.js';
import { simulateMonth } from '../services/simulateMonth.js';

const email = process.argv[2] ?? 'demo@nouveau.local';
if (!(await connectMongo())) process.exit(1);
try {
  console.log(JSON.stringify(await simulateMonth({ email }), null, 2));
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
await disconnectMongo();
