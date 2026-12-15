import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

import { defineConfig } from 'vite';

import { discoverLanServers } from './server/lan-discovery.js';

const rootDir = dirname(fileURLToPath(import.meta.url));

function attachLanDiscoveryMiddleware(middlewares) {
  middlewares.use('/api/lan/discover', async (req, res, next) => {
    const reqPath = (req.url || '/').split('?')[0];
    if (reqPath !== '/' && reqPath !== '') {
      next();
      return;
    }
    if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }

    try {
      const servers = await discoverLanServers({ timeoutMs: 260 });
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ servers }));
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ servers: [], error: err?.message || 'LAN discovery failed' }));
    }
  });
}

function lanDiscoveryPlugin() {
  return {
    name: '3jsaim-lan-discovery',
    configureServer(server) {
      attachLanDiscoveryMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachLanDiscoveryMiddleware(server.middlewares);
    },
  };
}

export default defineConfig({
  base: './',
  root: '.',
  publicDir: 'assets',
  plugins: [lanDiscoveryPlugin()],
  resolve: {
    extensions: ['.ts', '.js', '.mjs', '.json'],
    alias: {
      '@': resolve(rootDir, './src'),
      '@game': resolve(rootDir, './src/game'),
      '@physics': resolve(rootDir, './src/physics'),
      '@scene': resolve(rootDir, './src/scene'),
      '@ui': resolve(rootDir, './src/ui'),
      '@utils': resolve(rootDir, './src/utils'),
    },
  },
  server: {
    port: 3000,
    open: true,
    host: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    minify: 'terser',
    rollupOptions: {
      input: {
        main: resolve(rootDir, 'index.html'),
        classic: resolve(rootDir, 'classic.html'),
      },
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) {
            return 'three-vendor';
          }
          return undefined;
        },
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./tests/setup.js'],
    include: ['tests/**/*.test.{js,ts}'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['src/**/*.{js,ts}'],
      exclude: ['src/**/*.d.ts'],
      thresholds: {
        branches: 70,
        functions: 70,
        lines: 70,
        statements: 70,
      },
    },
  },
});
