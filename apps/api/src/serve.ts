import { serve } from '@hono/node-server';
import type { Hono } from 'hono';
import type { Log } from './log';

/** Listens until SIGTERM or SIGINT, then ends open requests and runs `close`. */
export function serveUntilStopped(
  app: Hono,
  options: { host: string; port: number; log: Log; close: () => Promise<void> },
): void {
  const { host, port, log } = options;
  const server = serve({ fetch: app.fetch, hostname: host, port }, (info) =>
    log('info', `listening on ${host}:${info.port}`),
  );
  let closing = false;
  const stop = () => {
    if (closing) return;
    closing = true;
    setTimeout(() => process.exit(1), 10_000).unref();
    server.close(() => {
      options.close().then(
        () => process.exit(0),
        () => process.exit(1),
      );
    });
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
