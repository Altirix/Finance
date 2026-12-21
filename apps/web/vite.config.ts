import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { inlineFavicon } from './favicon.ts';

export default defineConfig({
  plugins: [react(), inlineFavicon()],
  build: { target: 'es2022', sourcemap: false },
  // The browser only talks to its own origin; Vite passes the API on (apps/api/dev).
  server: { port: 5173, strictPort: true, proxy: { '/v1': 'http://127.0.0.1:8788' } },
});
