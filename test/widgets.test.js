// The `next_departures` dashboard widget, through the SDK's fake Gladys.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { registerIntegration } from '../src/app.js';
import { NEXT_DEPARTURES_WIDGET } from '../src/widgets.js';
import { TODAY, at, createTestService, encodeFeed } from './support/stas-fixtures.js';

async function start({ stops = 'Hotel de ville, BV1', routes } = {}) {
  const gladys = createFakeGladys({ config: { stops } });
  const { service, clock, fetch } = await createTestService({ routes });
  registerIntegration(gladys, { service });
  await gladys.connect();
  return { gladys, clock, fetch };
}

async function content(gladys, options) {
  const ack = await gladys.fake.widgetGet(NEXT_DEPARTURES_WIDGET, options);
  assert.equal(ack.success, true, ack.error);
  // [] = rendered exactly as sent: no field dropped, nothing over the budget.
  assert.deepEqual(validateWidgetContent(ack.data.content), []);
  return ack.data.content;
}

test('the widget shows the first followed stop: tiles, list, source and refresh', async () => {
  const { gladys } = await start();
  const { ttl_seconds: ttl, components } = await content(gladys);
  assert.equal(ttl, 60);
  assert.deepEqual(
    components.map((component) => component.type),
    ['text', 'value', 'value', 'value', 'status', 'text', 'button'],
  );
  assert.equal(components[0].text, 'HOTEL DE VILLE');
  assert.deepEqual(
    components.slice(1, 4).map((tile) => `${tile.label}: ${tile.value} ${tile.unit}`),
    ['T1 SOLAURE: 10 min', 'M3 COTONNE: 12 min', 'T1 HOPITAL NORD: 20 min'],
  );
  assert.deepEqual(
    components[4].items.map((item) => `${item.label} = ${item.value}`),
    ['M3 → COTONNE = 09:00 · 60 min', 'T1 → SOLAURE = 00:30 · 990 min'],
  );
  assert.equal(components[5].text, 'Theoretical STAS timetable');
  assert.deepEqual(components[6].action, {
    key: 'refresh',
    params: { stop: 'ext:test-integration:stop:hotel-de-ville' },
  });
});

test('the widget speaks the language of the viewer', async () => {
  const { gladys } = await start();
  const { components } = await content(gladys, { language: 'fr' });
  assert.equal(components.at(-2).text, 'Horaires théoriques de la STAS');
  assert.equal(components.at(-1).label, 'Rafraîchir');
});

test('the widget shows the chosen stop, and says when nothing leaves', async () => {
  const { gladys } = await start();
  const { components } = await content(gladys, {
    settings: { stop: 'ext:test-integration:stop:quay-bv1' },
    language: 'de',
  });
  assert.deepEqual(
    components.map((component) => component.type),
    ['text', 'text', 'button'],
  );
  assert.equal(components[1].text, 'Keine Abfahrt in den nächsten Stunden.');
});

test('without any followed stop, the widget explains what to do', async () => {
  const { gladys } = await start({ stops: '' });
  const { components } = await content(gladys, { language: 'es' });
  assert.equal(components.length, 1);
  assert.match(components[0].text, /Añada una parada/);
});

test('real-time delays and cancellations show in the list', async () => {
  const feed = encodeFeed([
    { tripId: 't2', startDate: TODAY, cancelled: true },
    { tripId: 't4', startDate: TODAY, updates: [{ sequence: 1, departure: { delay: 240 } }] },
  ]);
  const { gladys } = await start({ routes: { realtime: () => new Response(feed) } });
  const { components } = await content(gladys);
  const [, , , thirdTile, status, source] = components;
  assert.equal(thirdTile.label, 'M3 COTONNE', 'the cancelled T1 leaves the tiles');
  assert.deepEqual(
    status.items.map((item) => [item.value, item.color]),
    [
      ['08:20 · Cancelled', 'danger'],
      ['00:34 · 994 min (+4 min late)', 'warning'],
    ],
  );
  assert.equal(source.text, 'Real-time data from the STAS');
});

test('the refresh button refreshes the stop and answers with a toast', async () => {
  const { gladys, clock } = await start();
  clock.now = at('08:04');
  const ack = await gladys.fake.widgetAction(NEXT_DEPARTURES_WIDGET, 'refresh', {
    stop: 'ext:test-integration:stop:hotel-de-ville',
  });
  assert.equal(ack.success, true);
  assert.equal(ack.data.message.fr, 'Départs rafraîchis');
  assert.equal(gladys.fake.lastState('ext:test-integration:stop:hotel-de-ville:next-minutes'), 6);

  const unknown = await gladys.fake.widgetAction(NEXT_DEPARTURES_WIDGET, 'explode', {});
  assert.equal(unknown.success, false);
  const gone = await gladys.fake.widgetAction(NEXT_DEPARTURES_WIDGET, 'refresh', {
    stop: 'ext:test-integration:stop:atlantis',
  });
  assert.equal(gone.success, false);
});
