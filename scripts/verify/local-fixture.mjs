import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import http from 'node:http';

const excluded = /^(?:STEX_|GIT_|NODE_OPTIONS$|NODE_USE_ENV_PROXY$|.*_PROXY$|.*_API_KEY$|API_SERVER_KEY$)/i;

/** Start fixture services without inherited STEX credentials, Git overrides or proxies. */
export const fixtureEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !excluded.test(name)));

/** A browser debugging socket uses Node's process-wide proxy setting. */
export function requireDirectFixtureProcess() {
  const proxyEnabled = process.env.NODE_USE_ENV_PROXY === '1' ||
    process.execArgv.includes('--use-env-proxy') || /(?:^|\s|["'])--use-env-proxy(?:$|\s|["'])/.test(process.env.NODE_OPTIONS ?? '');
  if (!proxyEnabled) return;
  const env = { ...fixtureEnv };
  for (const name of ['STEX_BROWSER', 'STEX_VERIFY_PROOF_FONT']) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  const child = spawnSync(process.execPath, process.argv.slice(1), { env, stdio: 'inherit' });
  if (child.error) throw child.error;
  process.exit(child.status ?? 1);
}

/** Read the committed revision only when the supplied directory is itself a Git root. */
export function fixtureRevision(directory) {
  const read = (...args) => {
    const result = spawnSync('git', ['rev-parse', ...args], { cwd: directory, env: fixtureEnv, encoding: 'utf8' });
    return result.status === 0 ? result.stdout.trim() : null;
  };
  const top = read('--show-toplevel');
  const revision = read('--verify', 'HEAD');
  if (!top || realpathSync(top) !== realpathSync(directory) || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(revision ?? '')) {
    throw new Error('Pass the root of an initialized Git checkout for each fixture service.');
  }
  return revision;
}

/** Send synthetic HTTP input directly to a loopback service, without redirects or proxies. */
export function fixtureRequest(url, { method = 'GET', headers = {}, body, signal = AbortSignal.timeout(10_000) } = {}) {
  const target = new URL(url);
  if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1' || target.username || target.password) {
    throw new Error('Fixture requests must use HTTP on 127.0.0.1.');
  }
  return new Promise((resolve, reject) => {
    const request = http.request(target, { method, headers, signal, agent: false }, async (incoming) => {
      try {
        let size = 0;
        const parts = [];
        for await (const part of incoming) {
          size += part.length;
          if (size > 4 * 1024 * 1024) throw new Error('Fixture reply exceeded 4 MiB.');
          parts.push(part);
        }
        const bytes = parts.length ? Buffer.concat(parts) : null;
        resolve(new Response(bytes, { status: incoming.statusCode, headers: incoming.headers }));
      } catch (error) { reject(error); }
    });
    request.once('error', reject);
    request.end(body);
  });
}
