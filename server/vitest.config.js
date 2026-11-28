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
      METAAPI_MODE: 'mock',
    },
  },
});
