import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

describe('API skeleton', () => {
  const app = createApp();

  it('GET /api/health responds with service states', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.services).toHaveProperty('mongo');
    expect(res.body.services).toHaveProperty('redis');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('returns a JSON error for unknown routes', async () => {
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
  });
});
