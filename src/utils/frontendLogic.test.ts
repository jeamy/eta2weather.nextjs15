import assertEqual from 'node:assert/strict';
import { collectWeatherChannels, hasWeatherMeasurements, reconcileVisibleChannels } from './weatherChartUtils';
import { updateHeatingMode } from './heatingModeClient';
import { API } from '@/constants/apiPaths';
import { EtaButtons, EtaPos } from '@/reader/functions/types-constants/EtaConstants';
import { makeStore } from '@/redux';
import { storeData as storeEtaData } from '@/redux/etaSlice';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

const channels = collectWeatherChannels([
  { channels: { ch8: {}, ch2: {} } },
  { channels: { ch1: {}, ch5: {} } },
]);

assert(channels.join(',') === 'ch1,ch2,ch5,ch8', 'weather channels are combined across every data point and sorted');
assert(
  reconcileVisibleChannels(['ch1', 'ch2', 'ch3', 'ch4', 'ch5'], null).join(',') === 'ch1,ch2,ch3,ch4',
  'the first weather dataset initializes at most four visible channels',
);
assert(
  reconcileVisibleChannels(['ch1', 'ch2'], []).length === 0,
  'an explicit empty channel selection remains empty',
);
assert(
  reconcileVisibleChannels(['ch1'], ['ch1', 'ch8']).join(',') === 'ch1',
  'removed weather channels are pruned from the current selection',
);
const emptyPoint = {
  timestamp: '2026-11-01T12:00:00Z', temperature: null, humidity: null, pressure: null,
  indoor: { temperature: null, humidity: null }, channels: {},
};
assert(!hasWeatherMeasurements([]) && !hasWeatherMeasurements([emptyPoint]), 'empty weather rows do not produce a misleading blank chart');
assert(hasWeatherMeasurements([{ ...emptyPoint, temperature: 0 }]), 'zero is a valid weather measurement');
assert(hasWeatherMeasurements([{ ...emptyPoint, channels: { ch1: { temperature: 12, humidity: 52 } } }]), 'additional sensors count as weather measurements');

async function checkModeResponseRace() {
  const store = makeStore();
  const entry = (id: string, short: string, value: string, strValue: string) => ({
    id, short, value, strValue, parentId: null,
  });
  const oldHeat = entry('/old-heat', EtaButtons.HT, EtaPos.AUS, 'Aus');
  const currentHeat = { ...oldHeat, id: '/new-heat', long: 'Updated label' };
  const auto = entry('/auto', EtaButtons.AA, EtaPos.EIN, 'Ein');
  const oldTemperature = entry('/flow', 'VT', '400', '40 °C');
  const newTemperature = { ...oldTemperature, value: '470', strValue: '47 °C' };
  const newCircuit = entry('/circuit', EtaButtons.EAT, EtaPos.EIN, 'Ein');
  store.dispatch(storeEtaData({ [oldHeat.id]: oldHeat, [oldTemperature.id]: oldTemperature }));

  const buttonIds = { HT: currentHeat.id, AA: auto.id, KT: '/absent', GT: newCircuit.id, DT: '/reused' };
  const reused = entry('/reused', 'KZ', '750', '75 °C');
  const reply = Promise.withResolvers<Response>();
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      assertEqual.equal(url, API.ETA_HEATING_MODE);
      assertEqual.equal(init?.method, 'POST');
      assertEqual.deepEqual(JSON.parse(String(init?.body)), { targetButton: EtaButtons.HT, isManual: true });
      return reply.promise;
    };
    const pending = updateHeatingMode(store.dispatch, EtaButtons.HT, true);

    // A background response arrives with newer data and a new confirmed URI.
    store.dispatch(storeEtaData({
      [oldHeat.id]: oldHeat, [currentHeat.id]: currentHeat, [auto.id]: auto,
      [newTemperature.id]: newTemperature, [newCircuit.id]: newCircuit, [reused.id]: reused,
    }));
    reply.resolve(Response.json({ success: true, targetButton: EtaButtons.HT, buttonIds }));
    await pending;

    const data = store.getState().eta.data;
    assertEqual.strictEqual(data[oldHeat.id], oldHeat);
    assertEqual.strictEqual(data[newTemperature.id], newTemperature);
    assertEqual.strictEqual(data[newCircuit.id], newCircuit);
    assertEqual.strictEqual(data[reused.id], reused);
    assertEqual.equal(data['/absent'], undefined);
    assertEqual.deepEqual(data[currentHeat.id], { ...currentHeat, value: EtaPos.EIN, strValue: 'Ein' });
    assertEqual.deepEqual(data[auto.id], { ...auto, value: EtaPos.AUS, strValue: 'Aus' });

    globalThis.fetch = async () => Response.json({ success: false, error: 'unconfirmed' });
    await assertEqual.rejects(updateHeatingMode(store.dispatch, EtaButtons.HT, true), /unconfirmed/);
    globalThis.fetch = async () => Response.json({ success: true, targetButton: EtaButtons.HT, buttonIds: {} });
    await assertEqual.rejects(updateHeatingMode(store.dispatch, EtaButtons.HT, true), /Invalid heating mode confirmation/);
    assertEqual.strictEqual(store.getState().eta.data, data);
    console.log('PASS: delayed mode POST patches confirmed current buttons only and leaves newer unrelated ETA data intact');
  } finally {
    globalThis.fetch = originalFetch;
  }
}

void checkModeResponseRace().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
