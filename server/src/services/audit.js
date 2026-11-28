import { AuditLog } from '../models/AuditLog.js';
import { logger } from '../lib/logger.js';

const SENSITIVE = /pass(word)?|secret|token|hash|authorization|cookie|apikey/i;

/** Deep-copy a value with sensitive keys masked, so diffs are safe to persist. */
export function sanitize(value, depth = 0) {
  if (value == null || depth > 6) return value;
  if (Array.isArray(value)) return value.map((v) => sanitize(v, depth + 1));
  if (value instanceof Date || typeof value !== 'object') return value;
  const plain = typeof value.toObject === 'function' ? value.toObject() : value;
  return Object.fromEntries(
    Object.entries(plain).map(([k, v]) => [
      k,
      SENSITIVE.test(k) ? '[REDACTED]' : sanitize(v, depth + 1),
    ]),
  );
}

/**
 * Write an audit entry. Never throws: auditing must not break the request, but failures are logged.
 * @param {import('express').Request|null} req  source of ip/userAgent (optional)
 * @param {{actor?: any, action: string, target?: {kind: string, id: any}, before?: any, after?: any, meta?: any}} e
 */
export async function audit(req, e) {
  try {
    await AuditLog.create({
      actor: e.actor ?? req?.user?.id,
      action: e.action,
      target: e.target ? { kind: e.target.kind, id: String(e.target.id) } : undefined,
      diff:
        e.before || e.after ? { before: sanitize(e.before), after: sanitize(e.after) } : undefined,
      meta: sanitize(e.meta),
      ip: req?.ip,
      userAgent: req?.get?.('user-agent')?.slice(0, 300),
    });
  } catch (err) {
    logger.error({ err, action: e.action }, 'Failed to write audit log');
  }
}
