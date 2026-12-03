// -----------------------------------------------------------------------------
// Test fixtures: a tiny STAS network as a real GTFS ZIP, a GTFS-RT encoder,
// and a StasService wired to them — the tests never touch the network.
// -----------------------------------------------------------------------------

import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { createLogger } from '@gladysassistant/integration-sdk';
import { GTFS_RT_URL, GTFS_URL, StasService } from '../../src/stas/service.js';

// Thursday 3 December 2026, 08:00 in Saint-Étienne (UTC+1 in winter).
export const NOW = Date.parse('2026-12-03T07:00:00Z');
export const TODAY = '20261203';

/** Instant of a local Saint-Étienne time on 3 December 2026 (`HH:MM`). */
export const at = (clock, date = '2026-12-03') => Date.parse(`${date}T${clock}:00+01:00`);

const BOM = '\uFEFF';

export const GTFS_FILES = {
  'agency.txt': `${BOM}agency_id,agency_name,agency_url,agency_timezone
1,"SAINT-ETIENNE – STAS",https://www.reseau-stas.fr,Europe/Paris
`,
  'stops.txt': `${BOM}stop_id,stop_code,stop_name,stop_desc,stop_lat,stop_lon,location_type
HV1,1001,"HOTEL DE VILLE",,45.4397,4.3872,0
HV2,1002,"HOTEL DE VILLE",,45.4398,4.3874,0
BV1,2001,"BELLEVUE",,45.4210,4.3960,0
SOL,3001,"SOLAURE",,45.4400,4.4100,0
HN,4001,"HOPITAL NORD",,45.4700,4.3800,0
CH1,5001,"CHATEAUCREUX",,45.4430,4.4000,0
`,
  'routes.txt': `${BOM}route_id,agency_id,route_short_name,route_long_name,route_desc,route_type,route_url,route_color,route_text_color
50,1,"T1","HOPITAL NORD <> SOLAURE",,0,,E30613,
03,1,"M3","COTONNE <> TERRENOIRE",,11,,E84E0F,
`,
  'calendar.txt': `${BOM}service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
WEEK,1,1,1,1,1,1,1,20260101,20271231
WEEKEND,0,0,0,0,0,1,1,20260101,20271231
`,
  'calendar_dates.txt': `${BOM}service_id,date,exception_type
WEEKEND,20261203,1
WEEK,20261225,2
`,
  'trips.txt': `${BOM}route_id,service_id,trip_id,trip_headsign,trip_short_name,direction_id
50,WEEK,t1,"SOLAURE",,0
50,WEEK,t2,"HOPITAL NORD",,1
03,WEEK,t3,"COTONNE",,0
50,WEEK,t4,"SOLAURE",,0
03,WEEKEND,t5,"COTONNE",,0
`,
  'stop_times.txt': `${BOM}trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type
t1,08:00:00,08:00:00,HN,1,0,1
t1,08:10:00,08:10:00,HV1,2,,
t1,08:30:00,08:30:00,SOL,3,1,0
t2,08:05:00,08:05:00,SOL,1,0,1
t2,08:20:00,08:20:00,HV2,2,,
t2,08:40:00,08:40:00,HN,3,1,0
t3,08:12:00,08:12:00,HV1,1,0,1
t3,08:25:00,08:25:00,BV1,2,1,0
t4,24:30:00,24:30:00,HV1,1,0,1
t4,24:50:00,24:50:00,SOL,2,1,0
t5,09:00:00,09:00:00,HV1,1,0,1
t5,09:20:00,09:20:00,BV1,2,1,0
`,
};

/** Build a ZIP archive (deflate) from `{ name: content }`. */
export function buildZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBuffer = Buffer.from(name);
    const data = Buffer.from(content);
    const compressed = deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    locals.push(local, nameBuffer, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuffer);
    offset += 30 + nameBuffer.length + compressed.length;
  }
  const centralDirectory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralDirectory, end]);
}

export const GTFS_ZIP = buildZip(GTFS_FILES);

// --- GTFS-RT encoder (the subset the integration reads) -----------------------

function varint(value) {
  let big = BigInt.asUintN(64, BigInt(value));
  const bytes = [];
  do {
    let byte = Number(big & 0x7fn);
    big >>= 7n;
    if (big > 0n) byte |= 0x80;
    bytes.push(byte);
  } while (big > 0n);
  return Buffer.from(bytes);
}

const tag = (field, wire) => varint((field << 3) | wire);
const intField = (field, value) => Buffer.concat([tag(field, 0), varint(value)]);
const bytesField = (field, bytes) => Buffer.concat([tag(field, 2), varint(bytes.length), bytes]);
const textField = (field, text) => bytesField(field, Buffer.from(text));

function stopTimeEvent({ delay, time }) {
  return Buffer.concat([
    delay !== undefined ? intField(1, delay) : Buffer.alloc(0),
    time !== undefined ? intField(2, time) : Buffer.alloc(0),
  ]);
}

/**
 * Encode a GTFS-RT FeedMessage.
 * @param {{ tripId: string, startDate?: string, cancelled?: boolean, delay?: number,
 *   updates?: { sequence?: number, stopId?: string, departure?: object, arrival?: object, skipped?: boolean }[] }[]} trips
 */
export function encodeFeed(trips) {
  const header = Buffer.concat([textField(1, '2.0'), intField(3, Math.floor(NOW / 1000))]);
  const entities = trips.map((trip, index) => {
    const descriptor = Buffer.concat([
      textField(1, trip.tripId),
      trip.startDate ? textField(3, trip.startDate) : Buffer.alloc(0),
      trip.cancelled ? intField(4, 3) : Buffer.alloc(0),
    ]);
    const updates = (trip.updates ?? []).map((update) =>
      bytesField(
        2,
        Buffer.concat([
          update.sequence !== undefined ? intField(1, update.sequence) : Buffer.alloc(0),
          update.arrival ? bytesField(2, stopTimeEvent(update.arrival)) : Buffer.alloc(0),
          update.departure ? bytesField(3, stopTimeEvent(update.departure)) : Buffer.alloc(0),
          update.stopId ? textField(4, update.stopId) : Buffer.alloc(0),
          update.skipped ? intField(5, 1) : Buffer.alloc(0),
        ]),
      ),
    );
    const tripUpdate = Buffer.concat([
      bytesField(1, descriptor),
      ...updates,
      trip.delay !== undefined ? intField(5, trip.delay) : Buffer.alloc(0),
    ]);
    const entity = Buffer.concat([textField(1, `e${index}`), bytesField(3, tripUpdate)]);
    return bytesField(2, entity);
  });
  return Buffer.concat([bytesField(1, header), ...entities]);
}

// --- Service ----------------------------------------------------------------

/**
 * A fake `fetch` serving the fixtures. `routes.gtfs` / `routes.realtime` are
 * functions returning a Response (or throwing), swappable by the tests.
 */
export function createFakeFetch(routes = {}) {
  const calls = [];
  const handlers = {
    gtfs: () => new Response(GTFS_ZIP),
    realtime: () => new Response(null, { status: 204 }),
    ...routes,
  };
  const fakeFetch = async (url) => {
    calls.push(url);
    if (url === GTFS_URL) return handlers.gtfs();
    if (url === GTFS_RT_URL) return handlers.realtime();
    throw new Error(`Unexpected URL in a test: ${url}`);
  };
  fakeFetch.calls = calls;
  fakeFetch.handlers = handlers;
  return fakeFetch;
}

export async function temporaryDataDir() {
  return mkdtemp(join(tmpdir(), 'stas-test-'));
}

/** A StasService on the fixtures, its clock under the test's control. */
export async function createTestService({ routes, now = NOW, dataDir } = {}) {
  const clock = { now };
  const fetch = createFakeFetch(routes);
  const service = new StasService({
    dataDir: dataDir ?? (await temporaryDataDir()),
    fetch,
    now: () => clock.now,
    logger: createLogger({ level: 'silent' }),
  });
  return { service, fetch, clock };
}
