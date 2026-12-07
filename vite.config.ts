import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

export default defineConfig({
  root: 'web',
  plugins: [react(), tailwindcss()],
  build: { outDir: path.resolve(import.meta.dirname, 'dist'), emptyOutDir: true },
  server: {
    port: Number(process.env.PORT ?? 5180),
    strictPort: true,
    host: true,
    proxy: { '/api': `http://127.0.0.1:${process.env.API_PORT ?? 3180}`, '/uploads': `http://127.0.0.1:${process.env.API_PORT ?? 3180}` },
  },
  test: { root: '.', include: ['server/**/*.test.ts'] },
} as any);
