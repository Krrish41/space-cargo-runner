import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';

const here = (file: string) => path.resolve(import.meta.dirname, file);

/** Phaser reads these while it is built, to leave out what is switched off. */
const PHASER_FLAGS = {
  'typeof WEBGL_RENDERER': 'true',
  'typeof CANVAS_RENDERER': 'true',
  'typeof WEBGL_DEBUG': 'false',
  'typeof FEATURE_SOUND': 'false',
  'typeof PLUGIN_CAMERA3D': 'false',
  'typeof PLUGIN_FBINSTANT': 'false',
};

/** Writes sw.js, with the list of files the game needs. Wallet and admin code stay out: few people use them. */
function offlineCache(): Plugin {
  return {
    name: 'offline-cache',
    apply: 'build',
    generateBundle(_options, bundle) {
      const needed = new Set<string>();
      const follow = (name: string) => {
        const file = bundle[name];
        if (needed.has(name) || !file) return;
        needed.add(name);
        if (file.type !== 'chunk') return;
        for (const next of [...file.imports, ...(file.viteMetadata?.importedCss ?? []), ...(file.viteMetadata?.importedAssets ?? [])]) follow(next);
        for (const next of file.dynamicImports) if (!/WalletLayer|WithdrawForm|AdminApp/.test(next)) follow(next);
      };
      for (const file of Object.values(bundle)) {
        if (file.type === 'chunk' ? file.isEntry : /\.(woff2|webp)$/.test(file.fileName)) follow(file.fileName);
      }
      const source = fs.readFileSync(here('src/sw.js'), 'utf8').replace('= __FILES__', `= ${JSON.stringify([...needed].sort())}`);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig(({ command }) => {
  const building = command === 'build';
  const phaser = path.dirname(createRequire(import.meta.url).resolve('phaser/package.json'));
  return {
    base: '/space-cargo-runner/',
    plugins: [react(), offlineCache()],
    define: building ? PHASER_FLAGS : {},
    resolve: {
      alias: {
        shared: here('../../packages/shared/src/index.ts'),
        ...(building ? { 'phaser-src': path.join(phaser, 'src'), phaser: here('phaser-lite.js') } : {}),
      },
    },
    server: { port: 5190, strictPort: true },
    preview: { port: 5191, strictPort: true },
    build: {
      // Phaser is the largest part. It loads after the menu, in its own file.
      chunkSizeWarningLimit: 1000,
      // Pictures stay files, so they can load side by side and be cached one by one.
      assetsInlineLimit: 0,
    },
    test: {
      include: ['test/**/*.test.ts'],
      // Whole runs are played again here, which takes a while on a busy computer.
      testTimeout: 20_000,
    },
  };
});