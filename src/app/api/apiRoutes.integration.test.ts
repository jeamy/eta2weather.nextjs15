import { NextRequest } from 'next/server';
import { POST as postBatchMenuData } from './eta/readBatchMenuData/route';
import { POST as updateEtaValue } from './eta/update/route';
import { POST as updateConfig } from './config/route';
import { GET as getWeather } from './weather/route';
import { GET as getMenu } from './eta/menu/route';
import { defaultNames2Id, EtaConstants } from '@/reader/functions/types-constants/Names2IDconstants';
import { configCache, CONFIG_CACHE_KEY, names2idCache, NAMES2ID_CACHE_KEY } from '@/utils/cache';
import { defaultConfig } from '@/reader/functions/types-constants/ConfigConstants';
import { EtaApi } from '@/reader/functions/EtaApi';
import { deepEqual } from 'node:assert/strict';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

function jsonRequest(url: string, body: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

async function main(): Promise<void> {
  let response: Response = await getWeather(new Request('http://localhost/api/weather?range=90d'));
  assert(response.status === 400, 'weather route rejects unsupported time ranges');

  response = await postBatchMenuData(jsonRequest('http://localhost/api/eta/readBatchMenuData', {}));
  assert(response.status === 400, 'ETA batch route rejects a missing URI array');

  response = await postBatchMenuData(jsonRequest(
    'http://localhost/api/eta/readBatchMenuData',
    { uris: Array.from({ length: 501 }, (_, index) => `/test/${index}`) },
  ));
  assert(response.status === 413, 'ETA batch route enforces its maximum input size');

  response = await postBatchMenuData(jsonRequest(
    'http://localhost/api/eta/readBatchMenuData',
    { uris: [] },
  ));
  assert(response.status === 200, 'ETA batch route handles an empty request without contacting ETA');
  assert((await response.json()).success === true, 'empty ETA batch response has a successful contract');

  const config = { ...defaultConfig, s_eta: 'http://example.invalid' };
  configCache.set(CONFIG_CACHE_KEY, config);
  names2idCache.set(`${NAMES2ID_CACHE_KEY}:${config.f_names2id || 'f_names2id.json'}`, defaultNames2Id);
  const originalGetMenu = EtaApi.prototype.getMenu;
  let menuRequests = 0;
  EtaApi.prototype.getMenu = async () => ({
    result: ++menuRequests === 1 ? '<eta><menu/></eta>' : '<eta><menu><object uri="/1/2/3/4/5" name="Vorlauf"/></menu></eta>',
    error: null,
  });
  try {
    response = await getMenu();
    assert(response.status === 503, 'ETA menu route does not accept an empty tree');
    response = await getMenu();
    assert(response.status === 200, 'ETA menu route retries after an empty tree');
    deepEqual((await response.json()).data, [{ uri: '/1/2/3/4/5', name: 'Vorlauf', children: [] }]);
    await getMenu();
    deepEqual(menuRequests, 2, 'ETA menu route caches only the successful tree');
  } finally {
    EtaApi.prototype.getMenu = originalGetMenu;
  }

  response = await updateEtaValue(jsonRequest(
    'http://localhost/api/eta/update',
    { id: '/test', value: 1 },
    { origin: 'https://attacker.example' },
  ));
  assert(response.status === 403, 'ETA write route rejects tokenless cross-origin requests');

  response = await updateEtaValue(jsonRequest(
    'http://localhost/api/eta/update',
    { value: 1 },
    { origin: 'http://localhost' },
  ));
  assert(response.status === 400, 'ETA write route validates required fields before network access');

  const modeId = defaultNames2Id[EtaConstants.AUTOTASTE].id.slice(1);
  for (const id of [modeId, `/user/var/${modeId}`, `https://example.invalid/user/var/${modeId}`, encodeURIComponent(`/user/var/${modeId}`)]) {
    response = await updateEtaValue(jsonRequest(
      'http://localhost/api/eta/update',
      { id, value: '1803' },
      { origin: 'http://localhost' },
    ));
    assert(response.status === 400, 'direct mode button writes are rejected before network access');
  }

  const originalWrite = EtaApi.prototype.setUserVar;
  const originalFetch = globalThis.fetch;
  const writes: string[][] = [];
  EtaApi.prototype.setUserVar = async (id, value, begin, end) => {
    writes.push([id, value, begin, end]);
    return { result: 'ok', error: null };
  };
  globalThis.fetch = async () => { throw new Error('Unexpected network access in test'); };
  const updateWindow = (offsets: Record<string, unknown>) => updateEtaValue(jsonRequest(
    'http://localhost/api/eta/update', { id: '/user/var/1/2/3/4/5', value: '12', ...offsets }, { origin: 'http://localhost' },
  ));
  try {
    for (const [begin, end] of [
      ['', '24'], ['NaN', '24'], [1.5, 24], ['1e1', '24'], [null, 24], [[], 24],
      [-1, 24], [10, 97], [96, 96], [12, 12], [88, 24], [false, 0], [1, ''],
    ]) {
      response = await updateWindow({ begin, end });
      assert(response.status === 400, `ETA update rejects invalid offsets ${JSON.stringify([begin, end])}`);
    }
    assert(writes.length === 0, 'invalid offsets never reach the ETA write method');

    for (const offsets of [{ begin: '24', end: '32' }, { begin: 95, end: 96 },
      { end: '96' }, { begin: '0', end: '0' }, {}]) {
      response = await updateWindow(offsets);
      assert(response.status === 200, `ETA update accepts ${JSON.stringify(offsets)}`);
    }
    deepEqual(writes, [
      ['1/2/3/4/5', '12', '24', '32'], ['1/2/3/4/5', '12', '95', '96'],
      ['1/2/3/4/5', '12', '0', '96'], ['1/2/3/4/5', '12', '0', '0'], ['1/2/3/4/5', '12', '0', '0'],
    ]);
  } finally {
    EtaApi.prototype.setUserVar = originalWrite;
    globalThis.fetch = originalFetch;
  }

  response = await updateConfig(jsonRequest(
    'http://localhost/api/config',
    { key: '__unknown_config_key__', value: true },
    { origin: 'http://localhost' },
  ));
  assert(response.status === 400, 'config route rejects unknown keys before persistence');
}

void main();
