import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';

// This file runs as the one-server (Render free plan) setup. Settings are read at first import.
process.env.SERVE_CLIENT = 'true';
process.env.RENDER_EXTERNAL_URL = 'https://nouveau-test.onrender.com';

const { useTestDb } = await import('./helpers/index.js');
const { env, loadEnv } = await import('../src/config/env.js');
const { createApp } = await import('../src/app.js');
const { startKeepAwake } = await import('../src/lib/keepAwake.js');
const { preflight } = await import('../src/lib/preflight.js');
const { startInProcessBots } = await import('../src/jobs/index.js');

useTestDb();

describe('one server for the site and the API', () => {
  it('serves the website, deep links, and leaves /api alone', async () => {
    const app = createApp();
    const home = await request(app).get('/').set('Accept', 'text/html');
    expect(home.status).toBe(200);
    expect(home.headers['content-type']).toMatch(/html/);
    expect(home.headers['x-frame-options']).toBe('DENY');

    const deep = await request(app).get('/app/dashboard').set('Accept', 'text/html');
    expect(deep.status).toBe(200);
    expect(deep.text).toContain('<div id="root"');

    const api = await request(app).get('/api/health');
    expect(api.status).toBe(200);
    expect(api.body.status).toBe('ok');
    const missing = await request(app).get('/api/nope').set('Accept', 'application/json');
    expect(missing.status).toBe(404);
    expect(missing.headers['content-type']).toMatch(/json/);
  });
});

describe('staying awake on the free plan', () => {
  it('uses the address Render provides, and can be switched off', () => {
    expect(env.keepAwakeUrl).toBe('https://nouveau-test.onrender.com');
    const off = loadEnv({ ...process.env, KEEP_AWAKE: 'off' });
    expect(off.keepAwakeUrl).toBeUndefined();
    const vercel = loadEnv({ ...process.env, VERCEL: '1' });
    expect(vercel.keepAwakeUrl).toBeUndefined();
  });

  it('asks its own /api/health on a timer, survives a failed ping, and can be stopped', async () => {
    vi.useFakeTimers();
    const seen = [];
    let fail = true;
    const stop = startKeepAwake({
      url: 'https://x.onrender.com/',
      everyMs: 1000,
      fetchImpl: async (u) => {
        seen.push(u);
        if (fail) throw new Error('network');
        return { status: 200 };
      },
    });
    await vi.advanceTimersByTimeAsync(1000);
    fail = false;
    await vi.advanceTimersByTimeAsync(2000);
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    vi.useRealTimers();
    expect(seen).toEqual(Array(3).fill('https://x.onrender.com/api/health'));
  });

  it('the launch check accepts one server without Redis, and says so', () => {
    const f = preflight({ ...env, NODE_ENV: 'production', serverless: false, queueMode: 'inline' });
    expect(f.find((x) => x.check === 'QUEUE_MODE').level).toBe('warn');
    expect(f.find((x) => x.check === 'REDIS_URL')).toBeUndefined();
    expect(f.find((x) => x.check === 'KEEP_AWAKE').level).toBe('ok');
  });
});

describe('bots inside the API', () => {
  it('starts a timer that can be stopped', () => {
    const stop = startInProcessBots(60_000);
    expect(typeof stop).toBe('function');
    stop();
  });
});
