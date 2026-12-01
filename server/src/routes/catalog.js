import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { Notification } from '../models/Notification.js';
import { listPublicStrategies, getPublicStrategy, showcase } from '../services/strategies.js';
import { idParams } from '@nouveau/shared/trading';
import { AppError } from '../lib/errors.js';

/** Public, read-only strategy catalogue. Exposes performance stats, never internals. */
export function strategiesRouter() {
  const r = Router();
  r.get('/', async (_req, res) => res.json({ strategies: await listPublicStrategies() }));
  // Everything the marketing pages show, from the strategies' real cached track records.
  r.get('/showcase', async (_req, res) => {
    const strategies = await showcase();
    res.json({ strategies, sample: strategies.some((s) => s.sample) });
  });
  r.get('/:slug', validate({ params: z.object({ slug: z.string().max(60) }) }), async (req, res) =>
    res.json({ strategy: await getPublicStrategy(req.valid.params.slug) }),
  );
  return r;
}

export function notificationsRouter() {
  const r = Router();
  r.use(authenticate);
  const view = (n) => ({
    id: String(n._id),
    type: n.type,
    title: n.title,
    body: n.body,
    data: n.data,
    read: !!n.readAt,
    createdAt: n.createdAt,
  });

  r.get('/', async (req, res) => {
    const list = await Notification.find({ user: req.user.id }).sort({ createdAt: -1 }).limit(50);
    res.json({
      notifications: list.map(view),
      unread: await Notification.countDocuments({ user: req.user.id, readAt: { $exists: false } }),
    });
  });
  r.post('/read-all', async (req, res) => {
    await Notification.updateMany(
      { user: req.user.id, readAt: { $exists: false } },
      { readAt: new Date() },
    );
    res.status(204).end();
  });
  r.post('/:id/read', validate({ params: idParams }), async (req, res) => {
    const n = await Notification.findOneAndUpdate(
      { _id: req.valid.params.id, user: req.user.id },
      { readAt: new Date() },
      { new: true },
    );
    if (!n) throw new AppError(404, 'not_found', 'Notification not found.');
    res.json({ notification: view(n) });
  });
  return r;
}
