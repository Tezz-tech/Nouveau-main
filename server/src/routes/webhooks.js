import express, { Router } from 'express';
import { logger } from '../lib/logger.js';
import { WebhookRejected } from '../integrations/payments/errors.js';
import { handleWebhook } from '../services/billing.js';

const PROVIDERS = ['paystack', 'nowpayments'];

/**
 * Payment provider webhooks. These read the body as raw bytes, because the signature is over the
 * exact bytes sent; parsed-and-re-serialised JSON would not match. Mounted before express.json().
 *
 * Answers: 200 for a processed, repeated or irrelevant delivery (so the provider stops retrying),
 * 401 for a bad signature, and 500 if we failed (so the provider retries).
 */
export function webhooksRouter() {
  const r = Router();
  r.post('/:provider', express.raw({ type: () => true, limit: '200kb' }), async (req, res) => {
    const { provider } = req.params;
    if (!PROVIDERS.includes(provider))
      return res.status(404).json({ error: { code: 'not_found' } });
    if (!Buffer.isBuffer(req.body) || req.body.length === 0)
      return res.status(400).json({ error: { code: 'empty_body' } });
    try {
      const out = await handleWebhook(provider, req.body, req.headers);
      return res.status(200).json({ received: true, ...out });
    } catch (err) {
      if (err instanceof WebhookRejected) {
        logger.warn({ provider, reason: err.message }, 'Webhook rejected');
        return res.status(err.status).json({ error: { code: 'rejected' } });
      }
      logger.error({ provider, err: err.message }, 'Webhook processing failed');
      return res.status(500).json({ error: { code: 'processing_failed' } });
    }
  });
  return r;
}
