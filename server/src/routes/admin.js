import { Router } from 'express';
import { requireAdmin, requireRole } from '../middleware/auth.js';

/** Admin route tree. Every route needs admin role + 2FA; later phases add real endpoints here. */
export function adminRouter() {
  const r = Router();
  r.use(requireAdmin);

  r.get('/ping', (req, res) => res.json({ ok: true, role: req.user.role }));
  r.get('/super-ping', requireRole('super_admin'), (req, res) => res.json({ ok: true }));

  return r;
}
