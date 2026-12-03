// End-to-end: the real handlers (src/app.js) registered on the SDK's fake
// Gladys — connection, discovery, poll, manifest actions, configuration.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { registerIntegration } from '../src/app.js';
import { FEATURE, stopDevice } from '../src/devices/stop.js';
import { at, createTestService } from './support/stas-fixtures.js';

async function start({ config = { stops: 'Hotel de ville' }, routes } = {}) {
  const gladys = createFakeGladys({ config });
  const { service, clock, fetch } = await createTestService({ routes });
  const context = registerIntegration(gladys, { service });
  await gladys.connect();
  return { gladys, service, clock, fetch, context };
}

test('on connection: the stops are published, refreshed, and the status is connected', async () => {
  const { gladys, service } = await start();
  assert.deepEqual(
    gladys.fake.discoveredDevices.map((device) => device.name),
    ['STAS HOTEL DE VILLE'],
  );
  const ids = stopDevice.ids(gladys, service.stops[0]);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.NEXT_MINUTES)), 10);
  assert.deepEqual(gladys.fake.connectionStatus, { connected: true });
  assert.ok(gladys.fake.widgetRefreshes.includes('next_departures'));
});

test('a stop the timetable does not know is reported in the connection status', async () => {
  const { gladys } = await start({ config: { stops: 'Hotel de ville, Atlantis' } });
  assert.equal(gladys.fake.discoveredDevices.length, 1, 'the known stop still works');
  const status = gladys.fake.connectionStatus;
  assert.equal(status.connected, false);
  assert.match(status.message.en, /Unknown stop: Atlantis/);
  for (const language of ['fr', 'de', 'es']) {
    assert.match(status.message[language], /Atlantis/);
  }
});

test('without a timetable, the status says so and nothing is published', async () => {
  const { gladys } = await start({
    routes: {
      gtfs: () => {
        throw new Error('getaddrinfo ENOTFOUND');
      },
    },
  });
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.match(gladys.fake.connectionStatus.message.fr, /horaires de la STAS/);
  assert.equal(gladys.fake.discoveredDevices.length, 0);
});

test('a configuration update replaces the followed stops', async () => {
  const { gladys } = await start();
  await gladys.fake.configUpdated({ stops: 'Hotel de ville, HV2' });
  assert.deepEqual(
    gladys.fake.discoveredDevices.map((device) => device.external_id),
    ['ext:test-integration:stop:hotel-de-ville', 'ext:test-integration:stop:quay-hv2'],
  );
  assert.deepEqual(gladys.fake.connectionStatus, { connected: true });
});

test('a scan re-publishes the stops', async () => {
  const { gladys } = await start();
  await gladys.fake.scanRequest();
  assert.equal(gladys.fake.discoveredDevices.length, 1);
});

test('Gladys polls a stop through onPoll', async () => {
  const { gladys, clock } = await start();
  const [device] = gladys.fake.discoveredDevices;
  clock.now = at('08:05');
  assert.deepEqual(await gladys.fake.poll(device), { success: true });
  assert.equal(gladys.fake.lastState(`${device.external_id}:${FEATURE.NEXT_MINUTES}`), 5);
});

test('the "Search a stop" action lists names, lines and boarding points', async () => {
  const { gladys } = await start();
  const ack = await gladys.fake.action('search_stops', { query: 'ville' });
  assert.equal(ack.success, true);
  assert.equal(
    ack.data.message.en,
    'Name — lines — boarding points:\nHOTEL DE VILLE — M3, T1 — HV1, HV2',
  );
  assert.match(ack.data.message.fr, /^Nom — lignes — points d'arrêt :/);
  const none = await gladys.fake.action('search_stops', { query: 'Atlantis' });
  assert.match(none.data.message.es, /Ninguna parada STAS coincide con «Atlantis»/);
});

test('the "Download the timetable again" action reloads it and says when', async () => {
  const { gladys, fetch } = await start();
  const ack = await gladys.fake.action('reload_timetable');
  assert.equal(ack.success, true);
  assert.equal(ack.data.message.en, 'Timetable downloaded (03/12/2026 08:00), 1 stop(s) followed.');
  assert.equal(fetch.calls.filter((url) => url.endsWith('gtfs.aspx')).length, 2);

  fetch.handlers.gtfs = () => new Response('down', { status: 503 });
  const failed = await gladys.fake.action('reload_timetable');
  assert.equal(failed.success, false);
  assert.match(failed.error, /cannot be downloaded/);
});
