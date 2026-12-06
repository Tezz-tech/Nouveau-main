import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { getRedis, redisState } from '../lib/redis.js';
import { User } from '../models/User.js';
import { verifyAccessToken, isSessionActive } from '../services/tokens.js';

/**
 * Socket.io with two namespaces:
 *   /user   authenticated users. Each socket joins `user:<id>` and receives only that user's events.
 *   /admin  admins with a 2FA-verified session: system alerts, bot heartbeats (Phase 7).
 * The access token is sent in `auth.token` at connect time and checked the same way as for HTTP
 * (role and status come from the database, and a revoked session cannot connect).
 */
let io = null;
let sink = null;

async function authenticate(socket, next, { adminOnly }) {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('unauthenticated'));
    const claims = verifyAccessToken(token);
    const [user, active] = await Promise.all([
      User.findById(claims.sub).select('role status twoFactor.enabled'),
      isSessionActive(claims.sid),
    ]);
    if (!user || !active || user.status !== 'active') return next(new Error('unauthenticated'));
    if (
      adminOnly &&
      (!['admin', 'super_admin'].includes(user.role) ||
        (env.ADMIN_REQUIRE_2FA === 'on' &&
          (!user.twoFactor.enabled ||
            !claims.mfa ||
            Date.now() - Number(claims.mfaAt ?? 0) > env.ADMIN_MFA_MAX_AGE_HOURS * 3_600_000)))
    ) {
      return next(new Error('forbidden'));
    }
    socket.data.userId = String(user._id);
    socket.data.role = user.role;
    next();
  } catch {
    next(new Error('unauthenticated'));
  }
}

/** @param {import('node:http').Server} httpServer */
export function initRealtime(httpServer) {
  io = new Server(httpServer, {
    cors: { origin: env.clientOrigins, credentials: true },
    serveClient: false,
  });

  if (env.NODE_ENV === 'production' && redisState() === 'up') {
    import('@socket.io/redis-adapter')
      .then(({ createAdapter }) => {
        const pub = getRedis().duplicate();
        const sub = getRedis().duplicate();
        io.adapter(createAdapter(pub, sub));
        logger.info('Socket.io: Redis adapter enabled');
      })
      .catch((err) => logger.warn({ err: err.message }, 'Socket.io: Redis adapter unavailable'));
  }

  io.of('/user').use((s, n) => authenticate(s, n, { adminOnly: false }));
  io.of('/user').on('connection', (socket) => {
    socket.join(`user:${socket.data.userId}`);
    socket.emit('ready', { userId: socket.data.userId });
  });

  io.of('/admin').use((s, n) => authenticate(s, n, { adminOnly: true }));
  io.of('/admin').on('connection', (socket) => socket.join('admins'));

  return io;
}

export const getIo = () => io;

export async function closeRealtime() {
  if (io) await new Promise((r) => io.close(r));
  io = null;
}

/** Capture every emitted event (tests). */
export const setRealtimeSink = (fn) => {
  sink = fn;
};

export function emitToUser(userId, event, payload) {
  sink?.({ ns: 'user', room: String(userId), event, payload });
  io?.of('/user').to(`user:${userId}`).emit(event, payload);
}

export function emitToAdmins(event, payload) {
  sink?.({ ns: 'admin', room: 'admins', event, payload });
  io?.of('/admin').to('admins').emit(event, payload);
}
