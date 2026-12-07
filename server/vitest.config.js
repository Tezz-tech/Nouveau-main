import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./test/helpers/global-setup.js'],
    testTimeout: 20_000,
    hookTimeout: 120_000, // first run downloads the mongod binary
    // The mock MetaApi runs instantly in tests, and background schedulers stay off.
    env: {
      MOCK_SPEED: '0',
      QUEUE_MODE: 'inline',
      SCHEDULER_ENABLED: 'false',
      // Tests never use real keys, whatever is in server/.env (dotenv does not override these).
      NODE_ENV: 'test',
      METAAPI_MODE: 'mock',
      PAYSTACK_MODE: 'mock',
      NOWPAYMENTS_MODE: 'mock',
      AI_MODE: 'mock',
      MAIL_MODE: 'console',
      GEMINI_API_KEY: '',
      METAAPI_TOKEN: '',
      PAYSTACK_SECRET_KEY: '',
      NOWPAYMENTS_API_KEY: '',
      NOWPAYMENTS_IPN_SECRET: '',
      RATE_LIMITS: 'on',
      // Tests run as a normal server unless a file says otherwise (serverless.test.js does).
      VERCEL: '',
      DEPLOY_TARGET: '',
      CRON_SECRET: '',
      CALENDAR_FEED_URL: '',
    },
  },
});
