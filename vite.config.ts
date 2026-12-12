import { defineConfig, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import path from 'path';
import { execFile, execSync } from 'child_process';
import fs from 'fs';
import { quotaWindowsBridge } from './tools/quotaWindowsBridge';
import { projectShareBridge } from './tools/projectShareBridge';

// Get version from environment, git tag, or package.json
function getVersion(): string {
  // 1. Environment variable (set by GitHub Actions)
  if (process.env.VERSION) {
    return process.env.VERSION;
  }

  // 2. Try git tag
  try {
    const gitTag = execSync(
      'git describe --tags --exact-match 2>/dev/null || git describe --tags 2>/dev/null || echo ""',
      { encoding: 'utf8' }
    ).trim();
    if (gitTag) {
      return gitTag;
    }
  } catch {
    // Git not available or no tags
  }

  // 3. Fall back to package.json version
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8'));
    if (pkg.version && pkg.version !== '0.0.0') {
      return pkg.version;
    }
  } catch {
    // package.json not readable
  }

  return 'dev';
}

// Aggregate-only local ledger boundary. Credentials and raw runtime rows never leave Usage.
function ledgerHistoryBridge() {
  const attach = (server: {
    middlewares: {
      use: (
        handler: (
          req: import('http').IncomingMessage,
          res: import('http').ServerResponse,
          next: () => void
        ) => void
      ) => void;
    };
  }) => {
    server.middlewares.use((req, res, next) => {
      if (req.url?.split('?')[0] !== '/ledger-history') return next();
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/json');
      if (req.method !== 'GET') {
        res.statusCode = 405;
        res.end('{"error":"GET required"}');
        return;
      }
      execFile(
        '/home/david/projects/usage/.venv/bin/python',
        ['/home/david/projects/usage/scripts/cpamc_history.py'],
        { timeout: 8000, maxBuffer: 4 * 1024 * 1024 },
        (error, stdout) => {
          res.statusCode = error ? 503 : 200;
          res.end(error ? '{"error":"Ledger history unavailable"}' : stdout);
        }
      );
    });
  };
  return { name: 'local-ledger-history', configureServer: attach, configurePreviewServer: attach };
}

// Local auto sign-in (operator 2026-10-02: CPAMC must open without a key prompt).
// The key is read from the proxy's own password file per request and is served
// only to this PC, the Windows host (WSL 172.16/12), and Tailscale devices
// (100.64/10). Home Wi-Fi guests (192.168/16) and unknown Host names get 403.
const MANAGEMENT_PASSWORD_FILE = '/home/david/.config/cli-proxy-api/management-password';

function isTrustedClient(addr: string | undefined): boolean {
  const ip = (addr ?? '').replace(/^::ffff:/, '');
  if (ip === '::1' || ip.startsWith('127.')) return true;
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
  const [a, b] = parts;
  return (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127);
}

function isTrustedHost(host: string | undefined): boolean {
  const name = (host ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return name === 'localhost' || name === '::1' || /^\d{1,3}(\.\d{1,3}){3}$/.test(name);
}

function localSessionKey() {
  const attach = (server: {
    middlewares: {
      use: (
        handler: (
          req: import('http').IncomingMessage,
          res: import('http').ServerResponse,
          next: () => void
        ) => void
      ) => void;
    };
  }) => {
    server.middlewares.use((req, res, next) => {
      if (req.url?.split('?')[0] !== '/local-session-key') return next();
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/json');
      if (
        req.method !== 'GET' ||
        !isTrustedClient(req.socket.remoteAddress) ||
        !isTrustedHost(req.headers.host)
      ) {
        res.statusCode = 403;
        res.end('{"error":"forbidden"}');
        return;
      }
      fs.readFile(MANAGEMENT_PASSWORD_FILE, 'utf8', (error, text) => {
        const key = error ? '' : text.trim();
        res.statusCode = key ? 200 : 503;
        res.end(JSON.stringify(key ? { key } : { error: 'unavailable' }));
      });
    });
  };
  return { name: 'local-session-key', configureServer: attach, configurePreviewServer: attach };
}

// Keep the original Mix page and its polling on CPAMC's reachable port.
// Only this page may be framed by CPAMC on the same hostname (dev or bundled).
const frameableUsagePage: NonNullable<ProxyOptions['configure']> = (proxy) => {
  proxy.on('proxyRes', (response, request) => {
    const host = request.headers.host;
    if (!isTrustedHost(host)) return;
    const hostname = new URL(`http://${host}`).hostname;
    delete response.headers['x-frame-options'];
    response.headers['content-security-policy'] =
      `frame-ancestors 'self' http://${hostname}:5173 http://${hostname}:8317`;
    // The bundled app on 8317 probes this page from another origin. Vite's own CORS rule
    // covers only localhost, so Tailscale, LAN, and WSL IP origins need the same-host grant.
    const origin = request.headers.origin;
    if (origin === `http://${hostname}:8317` || origin === `http://${hostname}:5173`) {
      response.headers['access-control-allow-origin'] = origin;
      response.headers['vary'] = 'Origin';
    }
  });
};

const usageMixProxy: Record<string, ProxyOptions> = {
  '/mix.html': {
    target: 'http://127.0.0.1:47193',
    changeOrigin: true,
    configure: frameableUsagePage,
  },
  '/mix-seed.js': { target: 'http://127.0.0.1:47193', changeOrigin: true },
  '/live.json': { target: 'http://127.0.0.1:47193', changeOrigin: true },
  '/mix-hours': { target: 'http://127.0.0.1:47193', changeOrigin: true },
  '/snapshot.json': { target: 'http://127.0.0.1:47193', changeOrigin: true },
  '^/token-history.*\\.html$': {
    target: 'http://127.0.0.1:47193',
    changeOrigin: true,
    configure: frameableUsagePage,
  },
  '/token-history.json': { target: 'http://127.0.0.1:47193', changeOrigin: true },
};

// https://vitejs.dev/config/
export default defineConfig({
  optimizeDeps: {
    entries: ['index.html'],
  },
  plugins: [
    ledgerHistoryBridge(),
    quotaWindowsBridge(),
    projectShareBridge(),
    localSessionKey(),
    react(),
    viteSingleFile({
      removeViteModuleLoader: true,
    }),
  ],
  server: {
    host: '0.0.0.0',
    port: 5173,
    // Agent proof pages, builds, and logs must never reload the open tab.
    watch: {
      ignored: ['**/artifacts/**', '**/dist/**', '**/*.log', '**/.cpamc-dev.*'],
    },
    proxy: {
      ...usageMixProxy,
    },
  },
  preview: {
    proxy: usageMixProxy,
  },
  define: {
    __APP_VERSION__: JSON.stringify(getVersion()),
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  css: {
    modules: {
      localsConvention: 'camelCase',
      generateScopedName: '[name]__[local]___[hash:base64:5]',
    },
    preprocessorOptions: {
      scss: {
        additionalData: `@use "@/styles/variables.scss" as *;`,
      },
    },
  },
  build: {
    target: 'es2020',
    outDir: 'dist',
    assetsInlineLimit: 100000000,
    chunkSizeWarningLimit: 100000000,
    cssCodeSplit: false,
    rolldownOptions: {
      output: {
        codeSplitting: false,
      },
    },
  },
});
