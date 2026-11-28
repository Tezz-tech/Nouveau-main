import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./test/helpers/global-setup.js'],
    testTimeout: 20_000,
    hookTimeout: 120_000, // first run downloads the mongod binary
  },
});
