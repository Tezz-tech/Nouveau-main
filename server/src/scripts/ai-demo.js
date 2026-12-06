// Puts a clearly labelled SAMPLE customer into the connected database so the admin's "Open trades"
// panel and "Ask ISI AI what to do" button can be shown to a client, then runs the real AI on it.
//   npm run ai:demo -w server            add the sample customer (safe to re-run) and run the AI on it
//   npm run ai:demo -w server -- --remove  delete everything this script created
// It never calls the broker: the sample account has no MetaApi id, so the panel shows the stored
// trades. The sample customer cannot sign in (random password) and the sample strategy is hidden.
import { randomBytes } from 'node:crypto';
import { connectMongo, disconnectMongo } from '../lib/db.js';
import { CopiedTrade } from '../models/CopiedTrade.js';
import { Strategy } from '../models/Strategy.js';
import { TradingAccount } from '../models/TradingAccount.js';
import { User } from '../models/User.js';
import { AiCall } from '../models/BotEngine.js';
import { hashPassword } from '../services/auth.js';
import { getSettings } from '../services/settings.js';
import { adviseUser } from '../services/positions.js';
import { draftStrategyFromText } from '../services/ai.js';
import { limitsOf } from '../services/botEngine.js';

const EMAIL = 'sample.client@example.invalid';
const SLUG = 'sample-ai-demo-hidden';
const login = '900100';

if (!(await connectMongo())) process.exit(1);

const user = await User.findOne({ email: EMAIL });
const strategy = await Strategy.findOne({ slug: SLUG });

if (process.argv.includes('--remove')) {
  if (user) {
    await CopiedTrade.deleteMany({ user: user._id });
    await TradingAccount.deleteMany({ user: user._id });
    await User.deleteOne({ _id: user._id });
  }
  if (strategy) await Strategy.deleteOne({ _id: strategy._id });
  console.log('Sample customer, account, trades and strategy removed.');
  await disconnectMongo();
  process.exit(0);
}

const sample =
  user ??
  (await User.create({
    name: 'Sample client (demo data)',
    email: EMAIL,
    emailVerified: true,
    country: 'NG',
    passwordHash: await hashPassword(randomBytes(24).toString('base64url')),
    userType: 'trader',
    experienceMode: 'pro',
  }));
const strat =
  strategy ??
  (await Strategy.create({
    name: 'Sample strategy (demo data)',
    slug: SLUG,
    riskLevel: 2,
    markets: ['XAUUSD'],
    status: 'draft',
    visibility: 'hidden',
  }));
let account = await TradingAccount.findOne({ user: sample._id, login });
if (!account)
  account = await TradingAccount.create({
    user: sample._id,
    platform: 'mt5',
    server: 'Sample-Demo',
    login,
    connectionState: 'connected',
    balance: 250_000, // minor units: 2,500.00
    equity: 238_400,
    currency: 'USD',
    leverage: 100,
  });

if (!(await CopiedTrade.countDocuments({ user: sample._id }))) {
  const ago = (h) => new Date(Date.now() - h * 3_600_000);
  const row = (externalId, symbol, side, volume, openPrice, hoursAgo, net, closed) => ({
    tradingAccount: account._id,
    user: sample._id,
    strategy: strat._id,
    externalId,
    symbol,
    side,
    volume,
    openPrice,
    openTime: ago(hoursAgo),
    ...(closed ? { closeTime: ago(hoursAgo - 3), closePrice: openPrice + 5 } : {}),
    profit: net,
    net,
    currency: 'USD',
    status: closed ? 'closed' : 'open',
  });
  await CopiedTrade.insertMany([
    row('s1', 'XAUUSD', 'buy', 0.5, 2655.4, 6, -8200, false), // -82.00 floating
    row('s2', 'XAUUSD', 'buy', 0.3, 2648.9, 3, -2100, false),
    row('s3', 'EURUSD', 'sell', 1.0, 1.0842, 9, 3400, false),
    row('c1', 'XAUUSD', 'buy', 0.4, 2630.1, 30, 5200, true),
    row('c2', 'GBPUSD', 'sell', 0.5, 1.2711, 28, -1800, true),
    row('c3', 'XAUUSD', 'sell', 0.4, 2641.7, 52, 4100, true),
    row('c4', 'EURUSD', 'buy', 0.8, 1.0815, 70, -2600, true),
  ]);
}

console.log(`Sample customer ready: ${sample.name} (${String(sample._id)})`);
console.log("\n--- ISI AI: advice on this customer's open trades ---");
const { advice } = await adviseUser(null, sample._id, null);
console.log(JSON.stringify(advice, null, 2));

console.log('\n--- ISI AI: strategy drafted from plain English ---');
const settings = await getSettings();
const draft = await draftStrategyFromText({
  user: null,
  description:
    'Buy gold on the 1-hour chart when the 20 EMA is above the 50 EMA and price pulls back to the 20 EMA. Risk 1% per trade, stop loss at 1.5 times the average range, and only trade during the London and New York sessions.',
  symbol: 'XAUUSD',
  timeframe: 'H1',
  limits: limitsOf(settings),
});
console.log(
  JSON.stringify({ notes: draft.notes, problems: draft.problems, name: draft.def.name }, null, 2),
);

const spend = await AiCall.find().sort({ at: -1 }).limit(2).select('kind ok costUsd');
console.log('\nLogged AI calls:', JSON.stringify(spend));
await disconnectMongo();
process.exit(0);
