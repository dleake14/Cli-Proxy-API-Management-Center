import { execFile } from 'node:child_process';
import type { IncomingMessage, ServerResponse } from 'node:http';

// The existing Usage builder owns measured data, provenance, and HTML caching.
// CPAMC can serve it even when the monitor HTTP service is unavailable.
export function quotaWindowsBridge() {
  const pending = new Map<string, Promise<string>>();
  const attach = (server: {
    middlewares: {
      use: (handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void;
    };
  }) => {
    server.middlewares.use((req, res, next) => {
      const route = req.url?.split('?')[0].replace(/\/$/, '');
      if (route !== '/quota-windows' && route !== '/quota-windows-data' && route !== '/claude-usage') return next();
      const claude = route === '/claude-usage';
      const data = route === '/quota-windows-data' || claude;
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.statusCode = 405;
        res.setHeader('Allow', 'GET, HEAD');
        res.end();
        return;
      }
      let result = pending.get(route);
      if (!result) {
        result = new Promise<string>((resolve, reject) => {
          execFile(
            '/home/david/projects/usage/.venv/bin/python',
            [
              '/home/david/projects/usage/scripts/cpamc_quota_windows.py',
              ...(claude ? ['--claude'] : data ? ['--data'] : []),
            ],
            { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 },
            (error, stdout) => {
              pending.delete(route);
              if (error) reject(error);
              else resolve(stdout);
            }
          );
        });
        pending.set(route, result);
      }
      void result.then(
        (body) => {
          if (res.destroyed) return;
          res.setHeader('Content-Type', data ? 'application/json' : 'text/html; charset=utf-8');
          res.end(req.method === 'HEAD' ? undefined : body);
        },
        () => {
          if (res.destroyed) return;
          res.statusCode = 503;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end(req.method === 'HEAD' ? undefined : 'Quota data is temporarily unavailable.');
        }
      );
    });
  };
  return { name: 'local-quota-windows', configureServer: attach, configurePreviewServer: attach };
}
