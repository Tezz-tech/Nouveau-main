import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer } from 'node:http';
import { io as connect } from 'socket.io-client';
import { createApp } from '../src/app.js';
import { initRealtime, closeRealtime, emitToUser, emitToAdmins } from '../src/realtime/index.js';
import { revokeAllSessions } from '../src/services/tokens.js';
import { useTestDb } from './helpers/index.js';
import { sessionFor, adminSession } from './helpers/trading.js';

useTestDb();

let server;
let port;
const sockets = [];

beforeAll(async () => {
  server = createServer(createApp());
  initRealtime(server);
  await new Promise((r) => server.listen(0, r));
  port = server.address().port;
});
afterAll(async () => {
  sockets.forEach((s) => s.close());
  await closeRealtime();
  server.close();
});

function open(namespace, token) {
  const s = connect(`http://localhost:${port}/${namespace}`, {
    auth: { token },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  sockets.push(s);
  return s;
}
const once = (s, ev) => new Promise((resolve) => s.once(ev, resolve));
const outcome = (s) =>
  Promise.race([
    once(s, 'connect').then(() => 'connected'),
    once(s, 'connect_error').then((e) => e.message),
  ]);
const silent = (s, ev, ms = 200) =>
  new Promise((resolve) => {
    let got = false;
    s.once(ev, () => (got = true));
    setTimeout(() => resolve(!got), ms);
  });

describe('user namespace', () => {
  it('delivers events only to the signed-in user they are meant for', async () => {
    const a = await sessionFor();
    const b = await sessionFor();
    const sa = open('user', a.token);
    const sb = open('user', b.token);
    await Promise.all([once(sa, 'ready'), once(sb, 'ready')]);

    const got = once(sa, 'trade:opened');
    const bQuiet = silent(sb, 'trade:opened');
    emitToUser(a.id, 'trade:opened', { symbol: 'XAUUSD' });
    expect(await got).toEqual({ symbol: 'XAUUSD' });
    expect(await bQuiet).toBe(true);
  });

  it('rejects missing, forged and revoked tokens', async () => {
    expect(await outcome(open('user'))).toBe('unauthenticated');
    expect(await outcome(open('user', 'not.a.jwt'))).toBe('unauthenticated');
    const s = await sessionFor();
    await revokeAllSessions(s.user._id);
    expect(await outcome(open('user', s.token))).toBe('unauthenticated');
  });

  it('does not let a suspended user connect', async () => {
    const s = await sessionFor({ status: 'suspended' });
    expect(await outcome(open('user', s.token))).toBe('unauthenticated');
  });
});

describe('admin namespace', () => {
  it('admits only 2FA-verified admins', async () => {
    const user = await sessionFor();
    const noMfa = await sessionFor({ role: 'admin', twoFactor: { enabled: true } }, { mfa: false });
    const admin = await adminSession();
    expect(await outcome(open('admin', user.token))).toBe('forbidden');
    expect(await outcome(open('admin', noMfa.token))).toBe('forbidden');

    const s = open('admin', admin.token);
    expect(await outcome(s)).toBe('connected');
    const got = once(s, 'alert');
    await new Promise((r) => setTimeout(r, 50)); // let the server finish the room join
    emitToAdmins('alert', { level: 'info' });
    expect(await got).toEqual({ level: 'info' });
  });
});
