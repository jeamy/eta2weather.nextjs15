import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { POST as postHeatingMode } from '@/app/api/eta/heating-mode/route';
import { EtaApi } from '@/reader/functions/EtaApi';
import { getHeatingButtonIds } from './heatingMode';
import { BackgroundService } from './backgroundService';
import { DatabaseService } from './database/sqliteService';
import { WifiAf83Api } from '@/reader/functions/WifiAf83Api';
import { defaultNames2Id, EtaConstants } from '@/reader/functions/types-constants/Names2IDconstants';
import { defaultConfig } from '@/reader/functions/types-constants/ConfigConstants';
import { EtaButtons, EtaPos } from '@/reader/functions/types-constants/EtaConstants';
import { store } from '@/redux/store';
import { storeData as storeWifiData } from '@/redux/wifiAf83Slice';
import { storeData as storeEtaData } from '@/redux/etaSlice';
import { CONFIG_CACHE_KEY, configCache, NAMES2ID_CACHE_KEY, names2idCache, WIFIAF83_CACHE_KEY, wifiaf83Cache } from '@/utils/cache';
import { GET as getBackgroundStatus } from '@/app/api/background/status/route';

async function main() {
  const service = BackgroundService.getInstance() as any;
  const db = DatabaseService.getInstance();
  const originalInsert = db.insertEcowittLog;
  const originalFetch = WifiAf83Api.prototype.getAllRealtime;
  const originalWrite = EtaApi.prototype.setUserVar;
  const shared = globalThis as typeof globalThis & { __ETA2WEATHER_WIFI_REFRESH__?: Promise<any> | null };
  const now = Date.now();
  const allData = {
    indoor: { temperature: { value: '20', time: String(Math.floor(now / 1000)) } },
    outdoor: { temperature: { value: '6', time: String(Math.floor(now / 1000)) } },
  };
  let failedId: string | null = null;
  let writes = 0;
  let changeCircuitDuringScan = false;
  let unavailableFlow = false;
  let changeEndpointDuringScan = false;
  let holdOldModeRead: (() => Promise<void>) | undefined;
  let outdoorReading = '6 °C';
  const buttonIds = getHeatingButtonIds(defaultNames2Id);
  const actions: string[] = [];
  const shortById = Object.fromEntries(Object.entries(defaultNames2Id).map(([key, item]) => [item.id.slice(1), key]));

  service.config = { ...defaultConfig };
  service.names2Id = defaultNames2Id;
  service.cachedMenuNodes = [];
  service.cachedUris = Object.values(defaultNames2Id).map(item => item.id);
  service.lastFullEtaScan = Date.now();
  service.cleanupOldData = async () => undefined;
  service.updateAutomaticDelta = async () => { actions.push('delta'); };
  service.updateIndoorTemperatureDiff = async () => { actions.push('diff'); };
  service.updateTemperatureDiff = async () => { actions.push('mode'); };
  service.etaApi = {
    disposed: false,
    getUserVar: async (id: string) => {
      if (id === failedId) return { result: null, error: 'offline' };
      const key = shortById[id];
      if (changeEndpointDuringScan) {
        changeEndpointDuringScan = false;
        service.config = { ...service.config, s_eta: 'http://different.invalid' };
      }
      if (key === EtaConstants.EIN_AUS_TASTE && changeCircuitDuringScan) {
        changeCircuitDuringScan = false;
        const circuitId = defaultNames2Id[EtaConstants.EIN_AUS_TASTE].id;
        const etaData = store.getState().eta.data;
        store.dispatch(storeEtaData({
          ...etaData,
          [circuitId]: { ...etaData[circuitId], value: EtaPos.EIN, strValue: 'Ein' },
        }));
      }
      const value = key === EtaConstants.AUTOTASTE ? EtaPos.EIN : EtaPos.AUS;
      const strValue = key === EtaConstants.SCHIEBERPOS ? '0 %'
        : key === EtaConstants.VORLAUFTEMP ? (unavailableFlow ? '---' : '40 °C')
          : key === EtaConstants.AUSSENTEMP ? outdoorReading : value === EtaPos.EIN ? 'Ein' : 'Aus';
      const snapshot = { result: `<eta><value uri="/${id}" strValue="${strValue}">${value}</value></eta>`, error: null };
      if (key === EtaConstants.HEIZENTASTE) await holdOldModeRead?.();
      return snapshot;
    },
    setUserVar: async () => { writes++; throw new Error('Unexpected physical write'); },
  };
  db.insertEcowittLog = async () => undefined;
  WifiAf83Api.prototype.getAllRealtime = async () => { throw new Error('offline'); };
  try {
    wifiaf83Cache.set(WIFIAF83_CACHE_KEY, allData);
    const previous = { time: now - 120000, datestring: '', temperature: 4, indoorTemperature: 19, allData: null };
    store.dispatch(storeWifiData(previous));
    service.wifiRefreshSucceeded = true;
    await service.loadAndStoreData();
    assert.equal(store.getState().wifiAf83.data.time, previous.time);
    assert.equal(service.getDataFreshness().wifiFresh, false);
    assert.deepEqual(actions, []);
    assert.equal(writes, 0);
    const staleStatus = await (await getBackgroundStatus()).json();
    assert.equal(staleStatus.data.wifiAf83.time, previous.time);
    assert.equal(staleStatus.data.wifiAf83.stale, true);
    assert.equal(staleStatus.data.diagnostics.wifiFresh, false);
    assert.equal(staleStatus.data.diagnostics.etaDataFresh, true);

    shared.__ETA2WEATHER_WIFI_REFRESH__ = Promise.resolve(allData);
    failedId = defaultNames2Id[EtaConstants.SCHIEBERPOS].id.slice(1);
    await service.loadAndStoreData();
    assert.equal(service.getDataFreshness().etaFresh, false);
    const partialStatus = await (await getBackgroundStatus()).json();
    assert.equal(partialStatus.data.diagnostics.etaFresh, false);
    assert.equal(partialStatus.data.diagnostics.etaDataFresh, false);
    assert.equal(partialStatus.data.eta[defaultNames2Id[EtaConstants.SCHIEBERPOS].id], undefined);
    assert.deepEqual(actions, ['delta']);
    assert.equal(writes, 0);

    actions.length = 0;
    failedId = defaultNames2Id[EtaConstants.VORLAUFTEMP].id.slice(1);
    shared.__ETA2WEATHER_WIFI_REFRESH__ = Promise.resolve(allData);
    await service.loadAndStoreData();
    const failedFlowStatus = await (await getBackgroundStatus()).json();
    assert.equal(failedFlowStatus.data.diagnostics.etaDataFresh, false);
    assert.equal(failedFlowStatus.data.diagnostics.etaFresh, true);
    assert.equal(failedFlowStatus.data.eta[defaultNames2Id[EtaConstants.VORLAUFTEMP].id], undefined);
    assert.deepEqual(actions, ['delta', 'diff', 'mode']);
    assert.equal(writes, 0);

    actions.length = 0;
    failedId = null;
    unavailableFlow = true;
    shared.__ETA2WEATHER_WIFI_REFRESH__ = Promise.resolve(allData);
    await service.loadAndStoreData();
    const unavailableStatus = await (await getBackgroundStatus()).json();
    assert.equal(unavailableStatus.data.diagnostics.etaDataFresh, true);
    assert.equal(unavailableStatus.data.diagnostics.etaFresh, true);
    assert.equal(unavailableStatus.data.eta[defaultNames2Id[EtaConstants.VORLAUFTEMP].id].strValue, '---');
    assert.deepEqual(actions, ['delta', 'diff', 'mode']);
    assert.equal(writes, 0);

    actions.length = 0;
    unavailableFlow = false;
    shared.__ETA2WEATHER_WIFI_REFRESH__ = Promise.resolve(allData);
    await service.loadAndStoreData();
    assert.equal(service.getDataFreshness().etaFresh, true);
    assert.equal(service.getDataFreshness().wifiFresh, true);
    const recoveredStatus = await (await getBackgroundStatus()).json();
    assert.equal(recoveredStatus.data.wifiAf83.stale, false);
    assert.equal(recoveredStatus.data.diagnostics.etaFresh, true);
    assert.equal(recoveredStatus.data.diagnostics.etaDataFresh, true);
    assert.deepEqual(actions, ['delta', 'diff', 'mode']);
    assert.equal(writes, 0);

    actions.length = 0;
    const allUris = service.cachedUris;
    service.cachedUris = allUris.filter((uri: string) => uri !== defaultNames2Id[EtaConstants.VORLAUFTEMP].id);
    shared.__ETA2WEATHER_WIFI_REFRESH__ = Promise.resolve(allData);
    await service.loadAndStoreData();
    assert.equal(store.getState().eta.data[defaultNames2Id[EtaConstants.VORLAUFTEMP].id], undefined);
    assert.equal(service.getDataFreshness().etaFresh, true);
    assert.deepEqual(actions, ['delta', 'diff', 'mode']);
    service.cachedUris = allUris;

    const lastCompletePoll = service.lastCompleteEtaPoll;
    service.lastCompleteEtaPoll = Date.now() - 1200000;
    assert.equal(service.getDataFreshness().etaDataFresh, false);
    service.lastCompleteEtaPoll = lastCompletePoll;

    actions.length = 0;
    changeCircuitDuringScan = true;
    shared.__ETA2WEATHER_WIFI_REFRESH__ = Promise.resolve(allData);
    await service.loadAndStoreData();
    assert.equal(store.getState().eta.data[defaultNames2Id[EtaConstants.EIN_AUS_TASTE].id].value, EtaPos.EIN);
    assert.equal(service.getDataFreshness().etaFresh, false);
    assert.equal(service.getDataFreshness().etaDataFresh, true);
    assert.deepEqual(actions, ['delta']);
    assert.equal(writes, 0);

    actions.length = 0;
    // The target may not be cached yet; the old poll must not introduce it as Off.
    const { [buttonIds.HT]: _missingTarget, ...beforeModeWrite } = store.getState().eta.data;
    store.dispatch(storeEtaData(beforeModeWrite));
    const releaseModeRead = Promise.withResolvers<void>();
    const modeReadStarted = Promise.withResolvers<void>();
    holdOldModeRead = () => {
      modeReadStarted.resolve();
      return releaseModeRead.promise;
    };
    outdoorReading = '9 °C';
    configCache.set(CONFIG_CACHE_KEY, service.config);
    names2idCache.set(`${NAMES2ID_CACHE_KEY}:${service.config.f_names2id || 'f_names2id.json'}`, defaultNames2Id);
    const manualWrites: Array<[string, string]> = [];
    EtaApi.prototype.setUserVar = async (id, value) => {
      manualWrites.push([id, value]);
      return { result: '<ok/>', error: null };
    };
    shared.__ETA2WEATHER_WIFI_REFRESH__ = Promise.resolve(allData);
    const overlappingPoll = service.loadAndStoreData();
    try {
      await Promise.race([modeReadStarted.promise, overlappingPoll.then(() => {
        throw new Error('Poll did not reach the deferred mode read');
      })]);
      const response = await postHeatingMode(new NextRequest('http://localhost/api/eta/heating-mode', {
        method: 'POST',
        headers: { origin: 'http://localhost', 'content-type': 'application/json' },
        body: JSON.stringify({ targetButton: EtaButtons.HT, isManual: true }),
      }));
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { success: true, targetButton: EtaButtons.HT, buttonIds });
      assert.equal(service.getControlStatus().manualOverride, true);
      assert.equal(manualWrites.length, 5);
      assert.deepEqual(manualWrites.at(-1), [buttonIds.HT, EtaPos.EIN]);
    } finally {
      holdOldModeRead = undefined;
      releaseModeRead.resolve();
      await overlappingPoll;
    }
    const afterModeWrite = store.getState().eta.data;
    assert.equal(afterModeWrite[buttonIds.HT].value, EtaPos.EIN);
    assert.equal(afterModeWrite[buttonIds.AA].value, EtaPos.AUS);
    assert.equal(afterModeWrite[defaultNames2Id[EtaConstants.AUSSENTEMP].id].strValue, '9 °C');
    assert.equal(service.getDataFreshness().etaFresh, false);
    assert.equal(service.getDataFreshness().etaDataFresh, true);
    assert.deepEqual(actions, ['delta']);
    assert.equal(writes, 0);

    actions.length = 0;
    shared.__ETA2WEATHER_WIFI_REFRESH__ = Promise.resolve(allData);
    await service.loadAndStoreData();
    assert.equal(service.getDataFreshness().etaFresh, true);
    assert.equal(store.getState().eta.data[buttonIds.AA].value, EtaPos.EIN);
    assert.deepEqual(actions, ['delta', 'diff', 'mode']);

    actions.length = 0;
    changeEndpointDuringScan = true;
    shared.__ETA2WEATHER_WIFI_REFRESH__ = Promise.resolve(allData);
    await service.loadAndStoreData();
    assert.equal(service.getDataFreshness().etaDataFresh, false);
    assert.equal(service.getDataFreshness().etaFresh, false);
    assert.equal(service.lastFullEtaScan, null);
    assert.deepEqual(actions, []);
    assert.equal(writes, 0);
    // Exercise startup/menu recovery with no cached menu. Invalid replies must
    // not cause a second request in the same poll or fresh data/outputs.
    service.config = { ...defaultConfig };
    service.cachedMenuNodes = null;
    service.cachedUris = null;
    service.lastFullEtaScan = Date.now(); // focus on control polling; no full-data filesystem log
    const validMenu = `<eta><menu><fub uri="/40/10021" name="Heizung">${
      Object.values(defaultNames2Id).map(({ id }, index) => `<object uri="${id}" name="Variable ${index}"/>`).join('')
    }</fub></menu></eta>`;
    const menuReplies = ['<eta><menu/></eta>', '<eta><menu><fub uri="/40/10021" name="Heizung"/></menu></eta>', validMenu];
    let menuRequests = 0;
    service.etaApi.getMenu = async () => ({ result: menuReplies[menuRequests++], error: null });
    for (const failedPoll of [1, 2]) {
      await assert.rejects(service.loadAndStoreData(), /no readable variable URIs/);
      assert.equal(menuRequests, failedPoll);
      assert.equal(service.cachedMenuNodes, null);
      assert.equal(service.cachedUris, null);
      assert.equal(service.getDataFreshness().etaDataFresh, false);
      assert.equal(service.getDataFreshness().etaFresh, false);
      assert.deepEqual(actions, []);
    }
    await service.loadAndStoreData();
    assert.equal(menuRequests, 3);
    assert.equal(service.getDataFreshness().etaFresh, true);
    assert.deepEqual(actions, ['delta', 'diff', 'mode']);
    await service.loadAndStoreData();
    assert.equal(menuRequests, 3, 'a successful menu should be cached');
    assert.equal(writes, 0);
    console.log('PASS: empty and category-only ETA menus are retried on later polls; automatic control resumes with valid data');

    actions.length = 0;
    service.cachedMenuNodes = null;
    service.cachedUris = null;
    service.etaApi.getMenu = async () => {
      service.config = { ...service.config, s_eta: 'http://different.invalid' };
      return { result: validMenu, error: null };
    };
    await assert.rejects(service.loadAndStoreData(), /ETA source changed while loading the menu/);
    assert.equal(service.cachedMenuNodes, null);
    assert.equal(service.cachedUris, null);
    assert.equal(service.getDataFreshness().etaFresh, false);
    assert.deepEqual(actions, []);
    console.log('PASS: a menu from an ETA endpoint changed mid-request is never cached');

    console.log('PASS: stale WiFi and missing required ETA data pause control; flow temperature is optional');
    console.log('PASS: manual circuit status is not overwritten by an older in-flight ETA scan');
    console.log('PASS: an overlapping poll keeps the confirmed mode, commits unrelated data, and pauses control until the next scan');
    console.log('PASS: ETA poll freshness is separate from control readiness and invalidated on source changes');
  } finally {
    shared.__ETA2WEATHER_WIFI_REFRESH__ = null;
    db.insertEcowittLog = originalInsert;
    WifiAf83Api.prototype.getAllRealtime = originalFetch;
    EtaApi.prototype.setUserVar = originalWrite;
  }
}

void main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
