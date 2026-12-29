import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WifiAf83Api } from './WifiAf83Api';

async function main() {
  const originalFetch = globalThis.fetch;
  const root = process.cwd();
  const originalConfigPath = process.env.CONFIG_PATH;
  const directory = await mkdtemp(path.join(os.tmpdir(), 'eta-wifi-test-'));
  try {
    // All replies below are fixtures; no WiFi data or config from the installation is used.
    process.chdir(directory);
    process.env.CONFIG_PATH = path.join(directory, 'config.json');
    await mkdir('src/config', { recursive: true });
    const api = new WifiAf83Api();
    try {
      let bodyAborted = false;
      globalThis.fetch = async (_url, init) => new Response(new ReadableStream({
        start(stream) {
          const signal = init?.signal;
          assert(signal);
          signal.addEventListener('abort', () => {
            bodyAborted = true;
            stream.error(signal.reason);
          }, { once: true });
        },
      }));
      await assert.rejects(api.getAllRealtime(undefined, 20), /WiFi API request timed out/);
      assert(bodyAborted, 'the deadline must also abort a stalled body after HTTP headers');
      assert.equal(api.pendingRequests, 0);

      globalThis.fetch = async () => new Response('fixture-key=<not-json>');
      await assert.rejects(api.getAllRealtime(), { message: 'Invalid JSON response from WiFi API' });
      globalThis.fetch = async () => { throw new Error('fixture-key=should-not-be-logged'); };
      await assert.rejects(api.getAllRealtime(), { message: 'WiFi API request failed' });
    } finally {
      api.dispose();
    }
    console.log('PASS: WiFi deadline covers the body and failures do not expose upstream URL or payload');

    const [{ GET: read }, { GET: readAll }, { getWifiAf83Data }] = await Promise.all([
      import('@/app/api/wifiaf83/read/route'), import('@/app/api/wifiaf83/all/route'), import('@/utils/cache'),
    ]);
    const caller = new AbortController();
    const upstream = Promise.withResolvers<AbortSignal>();
    const response = Promise.withResolvers<Response>();
    let fetches = 0;
    globalThis.fetch = async (_url, init) => {
      const signal = init?.signal;
      assert(signal);
      fetches++;
      upstream.resolve(signal);
      return new Promise<Response>((resolve, reject) => {
        const onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
        response.promise.then(reply => {
          signal.removeEventListener('abort', onAbort);
          resolve(reply);
        }, reject);
        if (signal.aborted) onAbort();
      });
    };
    const aborted = read(new Request('http://localhost/api/wifiaf83/read', { signal: caller.signal }));
    const upstreamSignal = await upstream.promise;
    const continuing = readAll(new Request('http://localhost/api/wifiaf83/all'));
    caller.abort();
    assert.equal((await aborted).status, 500, 'the aborted waiter stops even before an upstream reply');
    assert(!upstreamSignal.aborted, 'the waiter must not dispose the shared API reader');
    const time = String(Math.floor(Date.now() / 1000));
    const data = { indoor: { temperature: { value: '21', time } }, outdoor: { temperature: { value: '6', time } } };
    response.resolve(Response.json({ code: 0, data }));
    const completed = await continuing;
    assert.equal(completed.status, 200);
    assert.deepEqual(await completed.json(), { success: true, data, stale: false });
    assert.equal(fetches, 1);
    console.log('PASS: aborting the first WiFi route waiter does not abort the shared refresh or mark it stale');

    let fallbackCalls = 0;
    let refreshes = 0;
    const fail = async () => { refreshes++; throw new Error('offline'); };
    const options = { forceRefresh: true, onFallback: () => { fallbackCalls++; } };
    assert.deepEqual(await Promise.all([
      getWifiAf83Data(fail, undefined, options), getWifiAf83Data(fail, undefined, options),
    ]), [data, data]);
    assert.equal(refreshes, 1);
    assert.equal(fallbackCalls, 2);
    console.log('PASS: both waiters receive the stale marker when a shared WiFi refresh falls back');
  } finally {
    globalThis.fetch = originalFetch;
    process.chdir(root);
    if (originalConfigPath === undefined) delete process.env.CONFIG_PATH;
    else process.env.CONFIG_PATH = originalConfigPath;
    await rm(directory, { recursive: true, force: true });
  }
}

void main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
