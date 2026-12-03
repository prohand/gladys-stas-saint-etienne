// The stop devices against the SDK's fake Gladys: discovery payload, states,
// scene triggers and the poller.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEVICE_FEATURE_CATEGORIES,
  DEVICE_FEATURE_UNITS,
  DEVICE_POLL_FREQUENCIES,
} from '@gladysassistant/integration-sdk';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import {
  DEVICE_BLUEPRINTS,
  buildDiscoveredDevices,
  createPoller,
  findStopByExternalId,
  refreshAllStops,
} from '../src/devices/index.js';
import {
  FEATURE,
  NO_DEPARTURE,
  TRIGGERS,
  createTriggerMemory,
  stopDevice,
} from '../src/devices/stop.js';
import { normalizeConfig } from '../src/config.js';
import { NOW, TODAY, at, createTestService, encodeFeed } from './support/stas-fixtures.js';

async function setup({ config = {}, routes } = {}) {
  const gladys = createFakeGladys();
  const { service, clock, fetch } = await createTestService({ routes });
  const context = {
    config: normalizeConfig({ stops: 'Hotel de ville, BV1', ...config }),
    memory: createTriggerMemory(),
  };
  await service.configure(context.config);
  const ids = stopDevice.ids(gladys, service.stops[0]);
  return { gladys, service, clock, fetch, context, ids };
}

test('every blueprint exposes the required shape', () => {
  for (const bp of DEVICE_BLUEPRINTS) {
    assert.equal(typeof bp.key, 'string');
    assert.equal(typeof bp.deviceExternalId, 'function');
    assert.equal(typeof bp.buildDevice, 'function');
    assert.equal(typeof bp.refresh, 'function');
  }
});

test('one device per followed stop, keyed by the stop and not by its label', async () => {
  const { gladys, service } = await setup();
  const devices = buildDiscoveredDevices(gladys, service);
  assert.deepEqual(
    devices.map((device) => [device.name, device.external_id]),
    [
      ['STAS HOTEL DE VILLE', 'ext:test-integration:stop:hotel-de-ville'],
      ['STAS BELLEVUE (BV1)', 'ext:test-integration:stop:quay-bv1'],
    ],
  );
  assert.deepEqual(devices[0].params, [{ name: 'lines', value: 'M3, T1' }]);
  assert.equal(findStopByExternalId(gladys, service, devices[1].external_id).key, 'quay-bv1');
  assert.equal(findStopByExternalId(gladys, service, 'ext:test-integration:stop:nope'), null);
});

test('Gladys accepts the discovery payload', async () => {
  // The fake checks the payload like the host API does (external_id prefix,
  // known category/type/unit, poll_frequency, the NOT NULL feature columns).
  const { gladys, service } = await setup();
  await gladys.publishDiscoveredDevices(buildDiscoveredDevices(gladys, service));
  assert.equal(gladys.fake.discoveredDevices.length, 2);
});

test('every feature carries the columns Gladys needs to create it', async () => {
  const { gladys, service } = await setup();
  for (const device of buildDiscoveredDevices(gladys, service)) {
    assert.equal(device.should_poll, true);
    assert.equal(device.poll_frequency, DEVICE_POLL_FREQUENCIES.EVERY_MINUTES);
    for (const feature of device.features) {
      const where = `${device.name} / ${feature.name}`;
      assert.ok(typeof feature.name === 'string' && feature.name.length > 0, `${where}: name`);
      assert.ok(Number.isFinite(feature.min), `${where}: min`);
      assert.ok(Number.isFinite(feature.max), `${where}: max`);
      assert.ok(feature.min <= feature.max, `${where}: min <= max`);
      assert.equal(feature.read_only, true, `${where}: read_only`);
      assert.equal(typeof feature.has_feedback, 'boolean', `${where}: has_feedback`);
      if (feature.category === DEVICE_FEATURE_CATEGORIES.DURATION) {
        assert.equal(feature.unit, DEVICE_FEATURE_UNITS.MINUTES);
      }
    }
  }
});

test('a refresh publishes the next departures of the stop', async () => {
  const { gladys, service, context, ids } = await setup();
  await refreshAllStops(gladys, service, context);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.NEXT_MINUTES)), 10);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.NEXT_DEPARTURE)), 'T1 → SOLAURE · 08:10');
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.SECOND_MINUTES)), 12);
  assert.equal(
    gladys.fake.lastState(ids.feature(FEATURE.SECOND_DEPARTURE)),
    'M3 → COTONNE · 08:12',
  );
  assert.equal(
    gladys.fake.lastState(ids.feature(FEATURE.DEPARTURES)),
    '10 min T1 → SOLAURE | 12 min M3 → COTONNE | 20 min T1 → HOPITAL NORD',
  );
  // BELLEVUE (BV1) is only a terminus in the fixtures: no departure.
  const bellevue = stopDevice.ids(gladys, service.stops[1]);
  assert.equal(gladys.fake.lastState(bellevue.feature(FEATURE.NEXT_DEPARTURE)), NO_DEPARTURE);
  assert.equal(gladys.fake.lastState(bellevue.feature(FEATURE.DEPARTURES)), NO_DEPARTURE);
  assert.equal(gladys.fake.lastState(bellevue.feature(FEATURE.NEXT_MINUTES)), undefined);
});

test('the number of listed departures follows the configuration, and so does the line filter', async () => {
  const { gladys, service, context, ids } = await setup({
    config: { departures_count: 1, lines: 'M3' },
  });
  await refreshAllStops(gladys, service, context);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.DEPARTURES)), '12 min M3 → COTONNE');
  assert.equal(
    gladys.fake.lastState(ids.feature(FEATURE.SECOND_DEPARTURE)),
    'M3 → COTONNE · 09:00',
  );
});

test('"departure soon" fires once per departure, within the notice', async () => {
  const { gladys, service, clock, context, ids } = await setup();
  await refreshAllStops(gladys, service, context);
  assert.deepEqual(gladys.fake.sceneEvents, [], 'nothing within 5 minutes at 08:00');

  clock.now = at('08:06');
  await refreshAllStops(gladys, service, context);
  assert.deepEqual(gladys.fake.sceneEvents, [
    {
      key: TRIGGERS.DEPARTURE_SOON,
      data: {
        device: ids.device,
        stop: 'HOTEL DE VILLE',
        line: 'T1',
        destination: 'SOLAURE',
        time: '08:10',
        minutes: 4,
        delay_minutes: 0,
        realtime: false,
      },
    },
  ]);

  clock.now = at('08:08');
  await refreshAllStops(gladys, service, context);
  assert.deepEqual(
    gladys.fake.sceneEvents.map((event) => `${event.data.line} ${event.data.time}`),
    ['T1 08:10', 'M3 08:12'],
    'the T1 does not fire twice, the M3 enters the window',
  );
});

test('"departure soon" is off with a notice of 0 minutes', async () => {
  const { gladys, service, clock, context } = await setup({ config: { alert_minutes: 0 } });
  clock.now = at('08:09');
  await refreshAllStops(gladys, service, context);
  assert.deepEqual(gladys.fake.sceneEvents, []);
});

test('delays and cancellations from the real-time feed fire their triggers once', async () => {
  const feed = encodeFeed([
    { tripId: 't3', startDate: TODAY, updates: [{ sequence: 1, departure: { delay: 7 * 60 } }] },
    { tripId: 't2', startDate: TODAY, cancelled: true },
  ]);
  const { gladys, service, clock, context } = await setup({
    config: { alert_minutes: 0 },
    routes: { realtime: () => new Response(feed) },
  });
  await refreshAllStops(gladys, service, context);
  clock.now += 31 * 1000; // the next real-time read
  await refreshAllStops(gladys, service, context);
  assert.deepEqual(
    gladys.fake.sceneEvents.map(({ key, data }) => [key, data.line, data.time, data.delay_minutes]),
    [
      [TRIGGERS.DEPARTURE_DELAYED, 'M3', '08:19', 7],
      [TRIGGERS.DEPARTURE_CANCELLED, 'T1', '08:20', 0],
    ],
  );
});

test('a refused scene event does not stop the refresh', async (t) => {
  const { gladys, service, clock, context, ids } = await setup();
  t.mock.method(gladys, 'publishSceneEvent', async () => {
    throw new Error('429');
  });
  clock.now = at('08:07');
  assert.equal(await refreshAllStops(gladys, service, context), 2);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.NEXT_MINUTES)), 3);
});

test('the poller refreshes a stop at the interval of the configuration', async () => {
  const { gladys, service, clock, context, ids } = await setup({ config: { poll_frequency: 120 } });
  const poll = createPoller();
  const device = { external_id: ids.device };
  assert.equal(await poll(gladys, service, device, context), true, 'the first poll reads');
  clock.now += DEVICE_POLL_FREQUENCIES.EVERY_MINUTES;
  assert.equal(await poll(gladys, service, device, context), false, 'skipped at 1 min');
  // Gladys' tick may land a little early: the read is still due.
  clock.now += DEVICE_POLL_FREQUENCIES.EVERY_MINUTES - 50;
  assert.equal(await poll(gladys, service, device, context), true, 'read again at 2 min');
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.NEXT_MINUTES)), 8);
  assert.equal(
    await poll(gladys, service, { external_id: 'ext:test-integration:stop:gone' }, context),
    false,
  );
});

test('the trigger memory forgets the departures long gone', () => {
  const memory = createTriggerMemory();
  assert.equal(memory.firstTime('a', NOW + 1000), true);
  assert.equal(memory.firstTime('a', NOW + 1000), false);
  memory.purge(NOW + 2000);
  assert.equal(memory.size, 0);
  assert.equal(memory.firstTime('a', NOW + 5000), true);
});
