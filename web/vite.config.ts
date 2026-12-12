import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const proxyConfig = {
  '/health': 'http://127.0.0.1:3000',
  '/auth': 'http://127.0.0.1:3000',
  '/ws-ticket': 'http://127.0.0.1:3000',
  '/boards': {
    target: 'http://127.0.0.1:3000',
    bypass(req: { headers?: { accept?: string } }) {
      if (req.headers?.accept?.includes('text/html')) {
        return '/index.html';
      }
      return undefined;
    }
  },
  '/invites': 'http://127.0.0.1:3000',
  '/demo': 'http://127.0.0.1:3000',
  '/ws': {
    target: 'http://127.0.0.1:3000',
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
