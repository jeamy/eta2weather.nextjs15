import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ToastProvider from '@/components/ToastProvider';
import ZeitfensterTab from '@/components/ZeitfensterTab';
import { parseXML } from '@/reader/functions/EtaData';
import { applyTimeWindowPatch, commitTimeWindowEdits, readTimeWindow, removeConfirmedWindowEdits, type TimeWindowEdit } from './zeitfensterSave';
import { validateTimeWindow } from './zeitfensterValidation';

function testRanges() {
  const read = (strValue: string, value = '0') => readTimeWindow(parseXML(
    `<eta><value uri="/user/var/1/2/3/4/5" strValue="${strValue}">${value}</value></eta>`, 'window', null,
  ));
  assert.deepEqual(read('6:15 - 8:00'), { start: '06:15', end: '08:00' });
  assert.deepEqual(read(' 6:15-24:00 '), { start: '06:15', end: '24:00' });
  assert.deepEqual(read('00:00 - 00:00'), { start: '00:00', end: '00:00' });
  assert.deepEqual(read('22:00 - 6:00'), { start: '22:00', end: '06:00' }, 'overnight ETA values can still be displayed');
  assert.deepEqual(read('', '6:15 - 8:00'), { start: '06:15', end: '08:00' }, 'unformatted range fallback is preserved');
  assert.deepEqual(read('06:01 - 08:00'), { start: '06:01', end: '08:00' }, 'a read value is not rounded');
  assert.equal(readTimeWindow(), null);
  for (const raw of ['', 'N/A', '---', '24:15 - 24:30', '06:60 - 08:00']) assert.equal(read(raw), null, raw);

  for (const [start, end, beginIndex, endIndex] of [
    ['06:15', '08:00', 25, 32], ['00:00', '00:00', 0, 0], ['00:00', '24:00', 0, 96], ['23:45', '24:00', 95, 96],
  ] as const) {
    assert.deepEqual(validateTimeWindow({ start, end }), { valid: true, begin: beginIndex, end: endIndex });
  }
  for (const [start, end] of [
    ['', '08:00'], ['06:00', ''], ['06:01', '08:00'], ['06:00', '07:59'], ['06:60', '08:00'],
    ['24:00', '24:00'], ['24:00', '00:00'], ['23:45', '24:15'], ['08:00', '08:00'], ['22:00', '06:00'],
  ]) {
    assert.equal(validateTimeWindow({ start, end }).valid, false, `${start}–${end}`);
  }
  assert.match(JSON.stringify(validateTimeWindow({ start: '22:00', end: '06:00' })), /Über Mitternacht/);

  const ranges = { '/a': { start: '06:00', end: '08:00' }, '/b': { start: '07:00', end: '09:00' } };
  const drafts = applyTimeWindowPatch({}, ranges, ['/a', '/b'], { start: '05:00' });
  assert.deepEqual(drafts, {
    '/a': { start: '05:00', end: '08:00' }, '/b': { start: '05:00', end: '09:00' },
  }, 'one-sided synced edits preserve each day’s other endpoint');
  assert.deepEqual(applyTimeWindowPatch(drafts, ranges, ['/a', '/b'], { end: '24:00' }), {
    '/a': { start: '05:00', end: '24:00' }, '/b': { start: '05:00', end: '24:00' },
  });
  assert.equal(applyTimeWindowPatch(drafts, ranges, ['/a', '/missing'], { end: '24:00' }), drafts,
    'missing sync participants block changes instead of fabricating data or applying a partial edit');

  const ui = renderToStaticMarkup(React.createElement(ToastProvider, null, React.createElement(ZeitfensterTab, {
    menuItems: [{ name: 'Heizzeiten', uri: '/schedule', children: [
      { name: 'Montag', uri: '/monday', children: [{ name: 'Zeitfenster 1', uri: '/window' }] },
    ] }],
  })));
  assert.match(ui, /Zeitfenster nicht verfügbar/);
  assert.doesNotMatch(ui, /06:00|08:00|<input|aria-label="Speichern"|timeline-shake/);
  console.log('PASS: ETA window reads, date boundaries, validation, synced editing and unavailable UI');
}

async function main() {
  testRanges();
  const edits: TimeWindowEdit[] = [
    { uri: '/a', start: '06:00', end: '08:00' },
    { uri: '/b', start: '06:00', end: '08:00' },
  ];
  let release: (() => void) | undefined;
  let resolved = false;
  let refreshed: string[] = [];
  const resultPromise = commitTimeWindowEdits(edits, async edit => {
    if (edit.uri === '/a') throw new Error('offline');
    await new Promise<void>(resolve => { release = resolve; });
  }, async uris => {
    refreshed = uris;
    return true;
  }).then(result => {
    resolved = true;
    return result;
  });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(resolved, false, 'partial failure waits for the other in-flight write');
  release?.();
  const result = await resultPromise;
  assert.deepEqual(refreshed, ['/b']);
  assert.deepEqual(result.confirmed.map(edit => edit.uri), ['/b']);
  assert.equal(result.failed.length, 1);

  const pending = {
    '/a': { start: '06:00', end: '08:00' },
    '/b': { start: '07:00', end: '09:00' },
  };
  assert.deepEqual(removeConfirmedWindowEdits(pending, result.confirmed), pending, 'newer edits are not cleared');
  assert.deepEqual(removeConfirmedWindowEdits({
    ...pending, '/b': { start: '06:00', end: '08:00' },
  }, result.confirmed), { '/a': pending['/a'] }, 'only confirmed, unchanged edits are cleared');

  const unreadable = await commitTimeWindowEdits(edits, async () => undefined, async () => false);
  assert.equal(unreadable.savedCount, 2);
  assert.equal(unreadable.readbackFailed, true);
  assert.deepEqual(unreadable.confirmed, [], 'failed readback preserves edits even if the writes succeeded');

  const failed = await commitTimeWindowEdits(edits, async () => { throw new Error('offline'); }, async () => {
    throw new Error('refresh must not be called');
  });
  assert.equal(failed.failed.length, 2);
  assert.equal(failed.savedCount, 0);
  assert.equal(failed.readbackFailed, false);
  console.log('PASS: time-window failures and concurrent edits do not discard unsaved input');
}

void main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
