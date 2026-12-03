import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig, parseList, DEFAULT_CONFIG } from '../src/config.js';

test('normalizeConfig returns the defaults when called with no argument', () => {
  assert.deepEqual(normalizeConfig(), {
    ...DEFAULT_CONFIG,
    stops: [],
    lines: [],
  });
});

test('the stops and lines are comma-separated lists', () => {
  const config = normalizeConfig({
    stops: ' Bellevue,, Hôtel de Ville ;27GA41\nSolaure',
    lines: 'T1, m3',
  });
  assert.deepEqual(config.stops, ['Bellevue', 'Hôtel de Ville', '27GA41', 'Solaure']);
  assert.deepEqual(config.lines, ['T1', 'm3']);
  assert.deepEqual(parseList(undefined), []);
});

test('normalizeConfig coerces numeric strings coming from a form, within bounds', () => {
  const config = normalizeConfig({
    departures_count: '5',
    alert_minutes: '0',
    delay_minutes: '99',
    poll_frequency: '10',
  });
  assert.equal(config.departures_count, 5);
  assert.equal(config.alert_minutes, 0);
  assert.equal(config.delay_minutes, 60);
  assert.equal(config.poll_frequency, 60, 'Gladys polls once a minute at most');
});

test('normalizeConfig falls back to the default for a missing or invalid number', () => {
  const config = normalizeConfig({ departures_count: '', poll_frequency: 'abc' });
  assert.equal(config.departures_count, DEFAULT_CONFIG.departures_count);
  assert.equal(config.poll_frequency, DEFAULT_CONFIG.poll_frequency);
});

test('the real-time data is on unless explicitly turned off', () => {
  assert.equal(normalizeConfig().realtime, true);
  assert.equal(normalizeConfig({ realtime: false }).realtime, false);
  assert.equal(normalizeConfig({ realtime: 'false' }).realtime, false);
  assert.equal(normalizeConfig({ realtime: true }).realtime, true);
});
