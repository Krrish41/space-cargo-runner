import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: '/space-cargo-runner/',
  plugins: [react()],
  resolve: {
    alias: {
      shared: path.resolve(import.meta.dirname, '../../packages/shared/src/index.ts'),
    },
  },
  server: { port: 5190, strictPort: true },
  preview: { port: 5191, strictPort: true },
  build: {
    // Phaser alone is about 1.2 MB. It loads after the menu, in its own file.
    chunkSizeWarningLimit: 1400,
  },
  test: {
    include: ['test/**/*.test.ts'],
  },
});
