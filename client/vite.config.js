import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Where the API runs while developing or previewing. Production serves /api from the same domain
// through the host's rewrite (see docs/DEPLOY.md), so this only matters locally and in e2e tests.
const api = process.env.API_URL ?? 'http://localhost:4000';
const proxy = {
  '/api': { target: api, changeOrigin: true },
  '/socket.io': { target: api, ws: true },
};

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy },
  preview: { proxy },
});
