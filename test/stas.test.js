// Unit tests of the STAS data layer: ZIP, CSV, time, GTFS, GTFS-RT, departures
// and the service (download, cache in /data, real-time feed).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { openZip, looksLikeZip } from '../src/stas/zip.js';
import { parseCsvLine, readCsv } from '../src/stas/csv.js';
import {
  addDays,
  formatClock,
  localDate,
  parseGtfsTime,
  serviceDayStart,
  weekday,
} from '../src/stas/time.js';
import {
  isServiceActive,
  linesAt,
  loadStops,
  loadTimetable,
  normalizeName,
  openGtfs,
  resolveStops,
  searchStopNames,
  slugify,
} from '../src/stas/gtfs.js';
import { parseTripUpdates, predictDeparture } from '../src/stas/realtime.js';
import { minutesUntil, nextDepartures } from '../src/stas/departures.js';
import { REALTIME_STATUS } from '../src/stas/service.js';
import { normalizeConfig } from '../src/config.js';
import {
  GTFS_FILES,
  GTFS_ZIP,
  NOW,
  TODAY,
  at,
  buildZip,
  createTestService,
  encodeFeed,
  temporaryDataDir,
} from './support/stas-fixtures.js';

const gtfs = openGtfs(GTFS_ZIP);
const allStops = await loadStops(gtfs);
const HOTEL_DE_VILLE = ['HV1', 'HV2'];
const timetable = await loadTimetable(gtfs, new Set([...HOTEL_DE_VILLE, 'BV1']));

const summary = (departures) =>
  departures.map(
    (d) => `${d.line}>${d.destination}@${formatClock(d.expected)}${d.cancelled ? 'X' : ''}`,
  );

// --- ZIP / CSV -----------------------------------------------------------------

test('the ZIP reader lists and inflates the GTFS files', async () => {
  assert.ok(looksLikeZip(GTFS_ZIP));
  assert.equal(looksLikeZip(Buffer.from('<html>')), false);
  const zip = openZip(GTFS_ZIP);
  assert.ok(zip.has('STOPS.txt'), 'names are case-insensitive');
  const chunks = [];
  for await (const chunk of zip.stream('routes.txt')) chunks.push(chunk);
  assert.equal(Buffer.concat(chunks).toString('utf8'), GTFS_FILES['routes.txt']);
  assert.throws(() => zip.stream('shapes.txt'), /not found/);
  assert.throws(() => openZip(Buffer.from('not a zip at all, sorry')), /Invalid ZIP/);
});

test('the ZIP reader accepts files zipped in a folder', () => {
  const zip = openZip(buildZip({ 'gtfs/stops.txt': 'stop_id\n' }));
  assert.ok(zip.has('stops.txt'));
});

test('the CSV reader handles quotes, doubled quotes and the byte order mark', async () => {
  assert.deepEqual(parseCsvLine('a,"b, c","d ""e""",'), ['a', 'b, c', 'd "e"', '']);
  const rows = [];
  for await (const row of readCsv(Readable.from(['\uFEFFid,name\r\n1,"A, B"\r\n\r\n2,C\r\n']))) {
    rows.push(row);
  }
  assert.deepEqual(rows, [
    { id: '1', name: 'A, B' },
    { id: '2', name: 'C' },
  ]);
});

test('an archive without stop times is refused', () => {
  assert.throws(() => openGtfs(buildZip({ 'stops.txt': 'stop_id\n' })), /routes.txt is missing/);
});

// --- Time --------------------------------------------------------------------------

test('times are Saint-Étienne local times, daylight saving included', () => {
  assert.equal(localDate(NOW), TODAY);
  assert.equal(formatClock(NOW), '08:00');
  assert.equal(formatClock(Date.parse('2026-07-01T06:00:00Z')), '08:00', 'UTC+2 in summer');
  assert.equal(localDate(Date.parse('2026-12-03T23:30:00Z')), '20261204');
  assert.equal(serviceDayStart(TODAY), Date.parse('2026-12-03T00:00:00+01:00'));
  // The GTFS service day is "noon minus 12 h": on the spring-forward day
  // (29 March 2026), 12:00:00 is noon local time.
  assert.equal(
    serviceDayStart('20260329') + 12 * 3600 * 1000,
    Date.parse('2026-03-29T12:00:00+02:00'),
  );
  assert.equal(addDays('20261231', 1), '20270101');
  assert.equal(addDays('20260301', -1), '20260228');
  assert.equal(weekday(TODAY), 3, 'Thursday');
  assert.equal(parseGtfsTime('25:04:30'), 25 * 3600 + 4 * 60 + 30);
  assert.equal(parseGtfsTime(''), null);
});

// --- GTFS --------------------------------------------------------------------------

test('stops are resolved by name, accents and case ignored, or by boarding point id', () => {
  const { stops, unknown } = resolveStops(allStops, [
    'Hôtel de Ville',
    'hotel de ville',
    'BV1',
    '4001',
    'Nowhere',
  ]);
  assert.deepEqual(unknown, ['Nowhere']);
  assert.deepEqual(stops, [
    { key: 'hotel-de-ville', name: 'HOTEL DE VILLE', stopIds: HOTEL_DE_VILLE },
    { key: 'quay-bv1', name: 'BELLEVUE (BV1)', stopIds: ['BV1'] },
    { key: 'quay-hn', name: 'HOPITAL NORD (HN)', stopIds: ['HN'] },
  ]);
  assert.equal(normalizeName("  Saint-Étienne l'Hôpital "), 'SAINT ETIENNE L HOPITAL');
  assert.equal(slugify('Hôtel de Ville'), 'hotel-de-ville');
});

test('the stop search ranks exact and prefix matches first', () => {
  assert.deepEqual(
    searchStopNames(allStops, 'hotel').map((match) => match.name),
    ['HOTEL DE VILLE'],
  );
  assert.deepEqual(searchStopNames(allStops, 'Solaure'), [{ name: 'SOLAURE', ids: ['SOL'] }]);
  assert.deepEqual(searchStopNames(allStops, '  '), []);
});

test('the timetable keeps the departures only, with their lines and calendars', () => {
  // Terminus rows (pickup_type 1) are arrivals, never departures.
  assert.equal(timetable.stopTimes.get('BV1'), undefined);
  assert.deepEqual(linesAt(timetable, HOTEL_DE_VILLE), ['M3', 'T1']);
  assert.deepEqual(timetable.routes.get('50'), {
    name: 'T1',
    longName: 'HOPITAL NORD <> SOLAURE',
    mode: 'tram',
    color: '#E30613',
  });
  assert.equal(isServiceActive(timetable, 'WEEK', TODAY), true);
  assert.equal(isServiceActive(timetable, 'WEEK', '20261225'), false, 'removed on Christmas');
  assert.equal(isServiceActive(timetable, 'WEEKEND', TODAY), true, 'added on that Thursday');
  assert.equal(isServiceActive(timetable, 'WEEKEND', '20261210'), false);
  assert.equal(isServiceActive(timetable, 'WEEK', '20280101'), false, 'after the end date');
});

// --- Departures --------------------------------------------------------------------

test('next departures follow the timetable, the calendar exceptions and the night service', () => {
  const departures = nextDepartures(timetable, HOTEL_DE_VILLE, { now: NOW });
  assert.deepEqual(summary(departures), [
    'T1>SOLAURE@08:10',
    'M3>COTONNE@08:12',
    'T1>HOPITAL NORD@08:20',
    'M3>COTONNE@09:00',
    // 24:30:00 of today's service day: half past midnight, tomorrow.
    'T1>SOLAURE@00:30',
  ]);
  const [first] = departures;
  assert.equal(first.scheduled, at('08:10'));
  assert.equal(first.realtime, false);
  assert.equal(first.serviceDate, TODAY);
  assert.equal(first.mode, 'tram');
  assert.equal(minutesUntil(first, NOW), 10);
});

test('the trips past midnight belong to the previous service day', () => {
  const afterMidnight = Date.parse('2026-12-04T00:10:00+01:00');
  const [departure] = nextDepartures(timetable, HOTEL_DE_VILLE, { now: afterMidnight, limit: 1 });
  assert.equal(departure.tripId, 't4');
  assert.equal(departure.serviceDate, TODAY);
  assert.equal(departure.expected, Date.parse('2026-12-04T00:30:00+01:00'));
});

test('departures are filtered by line and destination, and limited', () => {
  assert.deepEqual(
    summary(nextDepartures(timetable, HOTEL_DE_VILLE, { now: NOW, lines: ['m3'] })),
    ['M3>COTONNE@08:12', 'M3>COTONNE@09:00'],
  );
  assert.deepEqual(
    summary(nextDepartures(timetable, HOTEL_DE_VILLE, { now: NOW, destination: 'hôpital' })),
    ['T1>HOPITAL NORD@08:20'],
  );
  assert.equal(nextDepartures(timetable, HOTEL_DE_VILLE, { now: NOW, limit: 2 }).length, 2);
  assert.deepEqual(nextDepartures(timetable, ['BV1'], { now: NOW }), []);
});

test('a departure stays listed 30 s after its time, then goes', () => {
  const justLeft = at('08:10') + 20 * 1000;
  assert.equal(nextDepartures(timetable, HOTEL_DE_VILLE, { now: justLeft })[0].tripId, 't1');
  const gone = at('08:10') + 40 * 1000;
  assert.equal(nextDepartures(timetable, HOTEL_DE_VILLE, { now: gone })[0].tripId, 't3');
});

// --- GTFS-RT -----------------------------------------------------------------------

test('trip updates are decoded, negative delays included', () => {
  const updates = parseTripUpdates(
    encodeFeed([
      {
        tripId: 't1',
        startDate: TODAY,
        updates: [
          { sequence: 2, stopId: 'HV1', departure: { delay: -60 } },
          { sequence: 1, stopId: 'HN', departure: { time: Math.floor(at('08:01') / 1000) } },
        ],
      },
      { tripId: 't2', cancelled: true },
      { tripId: 't3', delay: 300 },
    ]),
  );
  assert.equal(updates.size, 3);
  const t1 = updates.get('t1');
  assert.equal(t1.startDate, TODAY);
  assert.equal(t1.cancelled, false);
  assert.deepEqual(
    t1.updates.map((u) => u.sequence),
    [1, 2],
    'sorted by stop sequence',
  );
  assert.equal(t1.updates[1].departure.delay, -60);
  assert.equal(updates.get('t2').cancelled, true);
  assert.equal(updates.get('t3').delay, 300);
  assert.equal(parseTripUpdates(new Uint8Array()).size, 0, 'an empty feed has no update');
  assert.throws(() => parseTripUpdates(Buffer.from([0x12, 0x05, 0x01])), /truncated/);
});

test('a prediction uses the stop update, else the previous delay, else the trip delay', () => {
  const scheduled = at('08:10');
  const ask = (tripUpdate, options = {}) =>
    predictDeparture(tripUpdate, {
      stopId: 'HV1',
      sequence: 2,
      scheduled,
      serviceDate: TODAY,
      ...options,
    });
  const time = Math.floor(at('08:13') / 1000);
  assert.deepEqual(ask({ updates: [{ sequence: 2, departure: { time } }] }), {
    expected: at('08:13'),
  });
  assert.deepEqual(ask({ updates: [{ stopId: 'HV1', arrival: { delay: 120 } }] }), {
    expected: scheduled + 120000,
  });
  assert.deepEqual(ask({ updates: [{ sequence: 1, departure: { delay: 180 } }] }), {
    expected: scheduled + 180000,
  });
  assert.deepEqual(ask({ updates: [], delay: -30 }), { expected: scheduled - 30000 });
  assert.deepEqual(ask({ updates: [{ sequence: 2, skipped: true }] }), { cancelled: true });
  assert.deepEqual(ask({ cancelled: true, updates: [] }), { cancelled: true });
  assert.equal(ask({ startDate: '20261202', updates: [], delay: 60 }), null, 'another day');
  assert.equal(ask({ updates: [{ sequence: 3, departure: { delay: 60 } }] }), null, 'later stop');
  assert.equal(ask(undefined), null);
});

test('real-time delays and cancellations reorder the departures', () => {
  const tripUpdates = parseTripUpdates(
    encodeFeed([
      { tripId: 't1', startDate: TODAY, updates: [{ sequence: 2, departure: { delay: 6 * 60 } }] },
      { tripId: 't2', startDate: TODAY, cancelled: true },
    ]),
  );
  const departures = nextDepartures(timetable, HOTEL_DE_VILLE, { now: NOW, tripUpdates, limit: 3 });
  assert.deepEqual(summary(departures), [
    'M3>COTONNE@08:12',
    'T1>SOLAURE@08:16',
    'T1>HOPITAL NORD@08:20X',
    'M3>COTONNE@09:00',
  ]);
  const late = departures[1];
  assert.equal(late.realtime, true);
  assert.equal(late.delay, 360);
  assert.equal(late.scheduled, at('08:10'));
});

// --- Service -----------------------------------------------------------------------

test('the service downloads the timetable once and keeps it in the data directory', async () => {
  const { service, fetch } = await createTestService();
  const { stops, unknown } = await service.configure(
    normalizeConfig({ stops: 'Hotel de ville, Nowhere' }),
  );
  assert.deepEqual(unknown, ['Nowhere']);
  assert.deepEqual(stops, [
    { key: 'hotel-de-ville', name: 'HOTEL DE VILLE', stopIds: HOTEL_DE_VILLE, lines: ['M3', 'T1'] },
  ]);
  assert.deepEqual(await readFile(service.archivePath), GTFS_ZIP);

  // A restart reads the copy kept on disk: no new download.
  const restarted = await createTestService({ dataDir: service.dataDir });
  restarted.clock.now = Date.now();
  await restarted.service.configure(normalizeConfig({ stops: 'Bellevue' }));
  assert.equal(restarted.fetch.calls.length, 0);
  assert.equal(fetch.calls.length, 1);
});

test('a copy older than a day is downloaded again, and kept when the portal is down', async () => {
  const dataDir = await temporaryDataDir();
  await writeFile(join(dataDir, 'stas-gtfs.zip'), GTFS_ZIP);
  const old = new Date(NOW - 3 * 24 * 3600 * 1000);
  await utimes(join(dataDir, 'stas-gtfs.zip'), old, old);
  const { service, fetch } = await createTestService({
    dataDir,
    routes: { gtfs: () => new Response('down', { status: 503 }) },
  });
  await service.configure(normalizeConfig({ stops: 'Hotel de ville' }));
  assert.equal(fetch.calls.length, 1, 'a fresh download was tried');
  assert.equal(service.stops.length, 1, 'the old copy serves meanwhile');
});

test('no timetable at all is an error, and an HTML page is not taken for an archive', async () => {
  const { service } = await createTestService({
    routes: { gtfs: () => new Response('<html>maintenance</html>') },
  });
  await assert.rejects(
    service.configure(normalizeConfig({ stops: 'Bellevue' })),
    /not a GTFS archive/,
  );
});

test('the real-time feed is read at most every 30 s, and its outages are tolerated', async () => {
  const feed = encodeFeed([
    { tripId: 't1', startDate: TODAY, updates: [{ sequence: 2, departure: { delay: 60 } }] },
  ]);
  const { service, fetch, clock } = await createTestService({
    routes: { realtime: () => new Response(feed) },
  });
  await service.configure(normalizeConfig({ stops: 'Hotel de ville' }));

  const [first] = await service.departures('hotel-de-ville');
  assert.equal(first.realtime, true);
  assert.equal(formatClock(first.expected), '08:11');
  assert.equal(service.realtime.status, REALTIME_STATUS.OK);
  await service.departures('hotel-de-ville');
  assert.equal(fetch.calls.filter((url) => url.endsWith('.pb')).length, 1, 'cached');

  fetch.handlers.realtime = () => new Response(null, { status: 204 });
  clock.now += 31 * 1000;
  await service.departures('hotel-de-ville');
  assert.equal(service.realtime.status, REALTIME_STATUS.EMPTY);

  fetch.handlers.realtime = () => {
    throw new Error('ECONNRESET');
  };
  clock.now += 31 * 1000;
  const departures = await service.departures('hotel-de-ville');
  assert.equal(service.realtime.status, REALTIME_STATUS.ERROR);
  assert.equal(departures[0].realtime, false, 'the timetable still answers');
});

test('the real-time feed is not read when the user turned it off', async () => {
  const { service, fetch } = await createTestService();
  await service.configure(normalizeConfig({ stops: 'Hotel de ville', realtime: false }));
  await service.departures('hotel-de-ville');
  assert.equal(fetch.calls.filter((url) => url.endsWith('.pb')).length, 0);
  assert.deepEqual(await service.departures('unknown-stop'), []);
});

test('the timetable is refreshed in the background once a day', async () => {
  const { service, fetch, clock } = await createTestService();
  await service.configure(normalizeConfig({ stops: 'Hotel de ville' }));
  clock.now += 25 * 3600 * 1000;
  await service.departures('hotel-de-ville');
  await service.pendingArchive;
  assert.equal(fetch.calls.filter((url) => url.endsWith('gtfs.aspx')).length, 2);
});

test('the stop search lists the lines of every match', async () => {
  const { service } = await createTestService();
  assert.deepEqual(await service.searchStops('ville'), [
    { name: 'HOTEL DE VILLE', ids: HOTEL_DE_VILLE, lines: ['M3', 'T1'] },
  ]);
});
