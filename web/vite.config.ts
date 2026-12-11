import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/health': 'http://127.0.0.1:3000',
      '/auth': 'http://127.0.0.1:3000',
      '/ws-ticket': 'http://127.0.0.1:3000',
      '/boards': 'http://127.0.0.1:3000',
      '/invites': 'http://127.0.0.1:3000',
      '/demo': 'http://127.0.0.1:3000',
      '/ws': {
        target: 'http://127.0.0.1:3000',
        ws: true
      }
    }
  }
});
