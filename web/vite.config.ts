import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const proxyTarget = process.env.VITE_PROXY_TARGET ?? 'http://127.0.0.1:3000';

const proxyConfig = {
  '/health': proxyTarget,
  '/auth': proxyTarget,
  '/ws-ticket': proxyTarget,
  '/boards': {
    target: proxyTarget,
    bypass(req: { headers?: { accept?: string } }) {
      if (req.headers?.accept?.includes('text/html')) {
        return '/index.html';
      }
      return undefined;
    }
  },
  '/invites': proxyTarget,
  '/demo': proxyTarget,
  '/ws': {
    target: proxyTarget,
    ws: true
  }
};

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: proxyConfig
  },
  preview: {
    port: 5173,
    proxy: proxyConfig
  }
});
