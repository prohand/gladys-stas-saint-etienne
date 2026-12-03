// Scene actions, run through the SDK's fake Gladys like a scene would.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { registerIntegration } from '../src/app.js';
import { FEATURE } from '../src/devices/stop.js';
import { TODAY, at, createTestService, encodeFeed } from './support/stas-fixtures.js';

const STOP = 'ext:test-integration:stop:hotel-de-ville';

async function start(routes) {
  const gladys = createFakeGladys({ config: { stops: 'Hotel de ville' } });
  const { service, clock, fetch } = await createTestService({ routes });
  registerIntegration(gladys, { service });
  await gladys.connect();
  return { gladys, clock, fetch };
}

test('get_next_departure returns the next departure as outputs', async () => {
  const { gladys } = await start();
  const ack = await gladys.fake.sceneAction('get_next_departure', { stop: STOP });
  assert.equal(ack.success, true);
  assert.deepEqual(ack.data.outputs, {
    found: true,
    stop: 'HOTEL DE VILLE',
    line: 'T1',
    destination: 'SOLAURE',
    time: '08:10',
    minutes: 10,
    delay_minutes: 0,
    realtime: false,
  });
});

test('get_next_departure filters by lines and destination', async () => {
  const { gladys } = await start();
  const byLine = await gladys.fake.sceneAction('get_next_departure', {
    stop: STOP,
    line: 'm3, T2',
  });
  assert.equal(byLine.data.outputs.line, 'M3');
  const byDestination = await gladys.fake.sceneAction('get_next_departure', {
    stop: STOP,
    destination: 'hopital',
  });
  assert.equal(byDestination.data.outputs.time, '08:20');
  const none = await gladys.fake.sceneAction('get_next_departure', { stop: STOP, line: 'T3' });
  assert.equal(none.data.outputs.found, false);
});

test('get_next_departure skips a cancelled departure and reports the delays', async () => {
  const feed = encodeFeed([
    { tripId: 't1', startDate: TODAY, cancelled: true },
    { tripId: 't3', startDate: TODAY, updates: [{ sequence: 1, departure: { delay: 120 } }] },
  ]);
  const { gladys } = await start({ realtime: () => new Response(feed) });
  const ack = await gladys.fake.sceneAction('get_next_departure', { stop: STOP });
  assert.deepEqual(
    [
      ack.data.outputs.line,
      ack.data.outputs.time,
      ack.data.outputs.delay_minutes,
      ack.data.outputs.realtime,
    ],
    ['M3', '08:14', 2, true],
  );
});

test('get_next_departure fails on a stop no longer followed', async () => {
  const { gladys } = await start();
  const ack = await gladys.fake.sceneAction('get_next_departure', {
    stop: 'ext:test-integration:stop:atlantis',
  });
  assert.equal(ack.success, false);
  assert.match(ack.error, /no longer followed/);
});

test('refresh_departures refreshes every stop now, real-time feed included', async () => {
  const { gladys, clock, fetch } = await start();
  const realtimeReads = () => fetch.calls.filter((url) => url.endsWith('.pb')).length;
  const before = realtimeReads();
  clock.now = at('08:03');
  const ack = await gladys.fake.sceneAction('refresh_departures');
  assert.deepEqual(ack.data.outputs, { stops: 1 });
  assert.equal(realtimeReads(), before + 1, 'not served from the 30 s cache');
  assert.equal(gladys.fake.lastState(`${STOP}:${FEATURE.NEXT_MINUTES}`), 7);
});
