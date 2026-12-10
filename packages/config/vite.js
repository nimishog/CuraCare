import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/** Shared Vite config for the CuraCare web portals. */
export function createViteConfig({ port }) {
  return defineConfig({
    plugins: [react(), tailwindcss()],
    server: { port, strictPort: true },
    preview: { port, strictPort: true },
    build: { sourcemap: false, chunkSizeWarningLimit: 900 },
  });
}
