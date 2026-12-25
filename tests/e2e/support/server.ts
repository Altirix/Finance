import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import {
  createServer,
  request,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGzip } from 'node:zlib';

/*
 * What a host does (docs/hosting.md): the built app and the API on one address, `/v1`
 * passed on, index.html for every other path. The API is the one of `pnpm dev`, with its made-up
 * accounts, in a folder and on a port of its own.
 */

const API = fileURLToPath(new URL('../../../apps/api', import.meta.url));
const DIST = fileURLToPath(new URL('../../../apps/web/dist', import.meta.url));

/** The policy a host serves the app with: the app must work when nothing else is allowed. */
const POLICY = /Content-Security-Policy "([^"]+)"/.exec(
  readFileSync(new URL('../../../config/finance.caddy', import.meta.url), 'utf8'),
)?.[1];
if (POLICY === undefined) throw new Error('No Content-Security-Policy in config/finance.caddy');
const HEADERS = { 'content-security-policy': POLICY, 'x-content-type-options': 'nosniff' };

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

function sendFile(url: string, gzip: boolean, response: ServerResponse): void {
  const wanted = path.join(DIST, path.normalize(new URL(url, 'http://localhost').pathname));
  const file =
    existsSync(wanted) && statSync(wanted).isFile() ? wanted : path.join(DIST, 'index.html');
  const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
  // Text goes out compressed, as a host sends it: Lighthouse counts what is downloaded.
  const packed = gzip && (type.startsWith('text/') || type === TYPES['.svg']);
  response.writeHead(200, {
    ...HEADERS,
    'content-type': type,
    ...(packed ? { 'content-encoding': 'gzip' } : {}),
  });
  const content = createReadStream(file);
  if (packed) content.pipe(createGzip()).pipe(response);
  else content.pipe(response);
}

function passOn(port: number, from: IncomingMessage, to: ServerResponse): void {
  const { method, url: target, headers } = from;
  const onward = request({ host: '127.0.0.1', port, method, path: target, headers }, (answer) => {
    to.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(to);
  });
  onward.on('error', () => to.destroy());
  from.pipe(onward);
}

async function listen(server: Server): Promise<number> {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('No port');
  return address.port;
}

async function close(server: Server): Promise<void> {
  server.closeAllConnections();
  server.close();
  await once(server, 'close');
}

/** A new server with the sample accounts. */
export async function startServer(): Promise<{ origin: string; stop: () => Promise<void> }> {
  if (!existsSync(path.join(DIST, 'index.html'))) {
    throw new Error('The web app is not built. Run: pnpm build');
  }
  const folder = await mkdtemp(path.join(tmpdir(), 'finance-e2e-'));
  let apiPort = 0;
  const site = createServer((from, to) => {
    const url = from.url ?? '/';
    if (url.startsWith('/v1/')) passOn(apiPort, from, to);
    else sendFile(url, /\bgzip\b/.test(String(from.headers['accept-encoding'])), to);
  });
  const origin = `http://localhost:${await listen(site)}`;

  const api = spawn(process.execPath, ['--import', 'tsx', 'dev/main.ts'], {
    cwd: API,
    env: {
      ...process.env,
      FINANCE_DEV_FOLDER: path.join(folder, 'db'),
      // It takes a free port and names it: one picked here could be gone by the time it starts.
      FINANCE_DEV_PORT: '0',
      FINANCE_DEV_ORIGIN: origin,
    },
  });
  let output = '';
  const ended = once(api, 'exit');
  const ready = new Promise<void>((resolve, reject) => {
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      const port = /listening on [^:]+:(\d+)\D/.exec(output)?.[1];
      if (port === undefined) return;
      apiPort = Number(port);
      resolve();
    };
    api.stdout.on('data', read);
    api.stderr.on('data', read);
    api.on('exit', () => reject(new Error(`The API stopped:\n${output}`)));
  });
  const stop = async () => {
    await close(site);
    api.kill('SIGTERM');
    await ended;
    await rm(folder, { recursive: true, force: true });
  };
  try {
    await ready;
  } catch (err) {
    await stop();
    throw err;
  }
  return { origin, stop };
}
