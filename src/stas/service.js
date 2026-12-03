// -----------------------------------------------------------------------------
// STAS service: owns the timetable of the followed stops and the real-time
// feed, and answers "what are the next departures at this stop?".
//
// Network:
//   - the GTFS archive is downloaded at most once a day and kept in /data
//     (the container's only writable volume), so a restart or an outage of
//     the open data portal never leaves the user without a timetable;
//   - the GTFS-RT feed is read at most every 30 s, whatever the number of
//     stops and widgets asking.
// -----------------------------------------------------------------------------

import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createLogger } from '@gladysassistant/integration-sdk';
import {
  linesAt,
  loadStops,
  loadTimetable,
  openGtfs,
  resolveStops,
  searchStopNames,
} from './gtfs.js';
import { looksLikeZip } from './zip.js';
import { parseTripUpdates } from './realtime.js';
import { nextDepartures } from './departures.js';

// Open data of Saint-Étienne Métropole, listed on transport.data.gouv.fr
// ("Réseau urbain STAS"). "horraires" is the producer's spelling.
export const GTFS_URL = 'https://bus-prod.saint-etienne-metropole.fr/Public/stas/api/gtfs.aspx';
export const GTFS_RT_URL =
  'https://bus-prod.saint-etienne-metropole.fr/Public/stas/api/horraires_tc/GTFS-RT.pb';

const ARCHIVE_FILE = 'stas-gtfs.zip';
const DAY_MS = 24 * 60 * 60 * 1000;
const REALTIME_TTL_MS = 30 * 1000;
const GTFS_TIMEOUT_MS = 90 * 1000;
const REALTIME_TIMEOUT_MS = 10 * 1000;

/** Real-time feed states, as shown to the user. */
export const REALTIME_STATUS = {
  DISABLED: 'disabled',
  OK: 'ok',
  EMPTY: 'empty',
  ERROR: 'error',
};

export class StasService {
  /**
   * @param {object} [options]
   * @param {string} [options.dataDir]     where the archive is kept
   * @param {typeof fetch} [options.fetch]
   * @param {() => number} [options.now]
   * @param {string} [options.gtfsUrl]
   * @param {string} [options.realtimeUrl]
   * @param {object} [options.logger]
   */
  constructor(options = {}) {
    this.dataDir = options.dataDir ?? process.env.STAS_DATA_DIR ?? '/data';
    this.fetch = options.fetch ?? ((...args) => globalThis.fetch(...args));
    this.now = options.now ?? Date.now;
    this.gtfsUrl = options.gtfsUrl ?? GTFS_URL;
    this.realtimeUrl = options.realtimeUrl ?? GTFS_RT_URL;
    this.logger = options.logger ?? createLogger({ name: 'stas' });

    this.archive = null; // { gtfs, allStops, downloadedAt }
    this.timetable = null;
    this.stops = []; // [{ key, name, stopIds, lines }]
    this.unknownStops = [];
    this.config = { stops: [], lines: [], realtime: true };
    this.realtime = { fetchedAt: 0, tripUpdates: new Map(), status: REALTIME_STATUS.EMPTY };
    this.pendingArchive = null;
    this.pendingRealtime = null;
  }

  get archivePath() {
    return join(this.dataDir, ARCHIVE_FILE);
  }

  /** When the timetable in use was published by the open data portal (ms), or null. */
  get timetableDate() {
    return this.archive?.downloadedAt ?? null;
  }

  // --- Static timetable -----------------------------------------------------

  async download() {
    const response = await this.fetch(this.gtfsUrl, {
      signal: AbortSignal.timeout(GTFS_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`STAS timetable download failed (HTTP ${response.status})`);
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!looksLikeZip(buffer)) {
      throw new Error('STAS timetable download failed (not a GTFS archive)');
    }
    openGtfs(buffer); // refuse an archive missing a file before replacing the good one
    try {
      await mkdir(this.dataDir, { recursive: true });
      const temporary = `${this.archivePath}.tmp`;
      await writeFile(temporary, buffer);
      await rename(temporary, this.archivePath);
    } catch (err) {
      // Not fatal: the timetable still works from memory until the restart.
      this.logger.warn(`Cannot keep the timetable in ${this.dataDir}: ${err.message}`);
    }
    return { buffer, downloadedAt: this.now() };
  }

  async readCachedArchive() {
    try {
      const [buffer, info] = await Promise.all([
        readFile(this.archivePath),
        stat(this.archivePath),
      ]);
      return { buffer, downloadedAt: info.mtimeMs };
    } catch {
      return null;
    }
  }

  /**
   * Load the archive: the copy in /data when it is less than a day old, a
   * fresh download otherwise — falling back to the old copy when the portal
   * is down.
   */
  async loadArchive({ force = false } = {}) {
    let source = force ? null : await this.readCachedArchive();
    if (!source || this.now() - source.downloadedAt > DAY_MS) {
      try {
        this.logger.info('Downloading the STAS timetable...');
        source = await this.download();
      } catch (err) {
        // An explicit reload reports the failure; otherwise an old timetable
        // beats no timetable.
        source = force ? null : (source ?? (await this.readCachedArchive()));
        if (!source) {
          throw err;
        }
        this.logger.warn(`${err.message}: using the copy kept on disk`);
      }
    }
    const gtfs = openGtfs(source.buffer);
    const allStops = await loadStops(gtfs);
    this.archive = { gtfs, allStops, downloadedAt: source.downloadedAt };
    return this.archive;
  }

  async ensureArchive({ force = false } = {}) {
    if (this.archive && !force) {
      return this.archive;
    }
    if (!this.pendingArchive) {
      this.pendingArchive = this.loadArchive({ force }).finally(() => {
        this.pendingArchive = null;
      });
    }
    return this.pendingArchive;
  }

  async buildTimetable() {
    const { gtfs, allStops } = this.archive;
    const { stops, unknown } = resolveStops(allStops, this.config.stops);
    const stopIds = new Set(stops.flatMap((stop) => stop.stopIds));
    const timetable = await loadTimetable(gtfs, stopIds);
    this.timetable = timetable;
    this.unknownStops = unknown;
    this.stops = stops.map((stop) => ({ ...stop, lines: linesAt(timetable, stop.stopIds) }));
  }

  /**
   * Apply the configuration: resolve the followed stops and load their
   * timetable. Throws when no timetable can be obtained at all.
   * @param {{ stops: string[], lines: string[], realtime: boolean }} config
   */
  async configure(config) {
    this.config = config;
    await this.ensureArchive();
    await this.buildTimetable();
    if (this.unknownStops.length > 0) {
      this.logger.warn(`Unknown STAS stops: ${this.unknownStops.join(', ')}`);
    }
    return { stops: this.stops, unknown: this.unknownStops };
  }

  /** Download the timetable again now (manifest action, daily refresh). */
  async reloadTimetable() {
    await this.ensureArchive({ force: true });
    await this.buildTimetable();
    return this.stops;
  }

  /**
   * Refresh the timetable once a day, in the background: departures keep
   * being served from the current one meanwhile.
   */
  refreshTimetableIfStale() {
    if (!this.archive || this.pendingArchive || this.now() - this.archive.downloadedAt <= DAY_MS) {
      return;
    }
    this.ensureArchive({ force: true })
      .then(() => this.buildTimetable())
      .catch((err) => this.logger.warn(`Daily timetable refresh failed: ${err.message}`));
  }

  // --- Real time --------------------------------------------------------------

  async fetchRealtime() {
    try {
      const response = await this.fetch(this.realtimeUrl, {
        signal: AbortSignal.timeout(REALTIME_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      // The producer answers 204 No Content when it has nothing to publish.
      const bytes = response.status === 204 ? new Uint8Array() : await response.arrayBuffer();
      const tripUpdates = parseTripUpdates(new Uint8Array(bytes));
      this.realtime = {
        fetchedAt: this.now(),
        tripUpdates,
        status: tripUpdates.size > 0 ? REALTIME_STATUS.OK : REALTIME_STATUS.EMPTY,
      };
    } catch (err) {
      this.logger.warn(`STAS real-time feed unavailable: ${err.message}`);
      this.realtime = {
        fetchedAt: this.now(),
        tripUpdates: new Map(),
        status: REALTIME_STATUS.ERROR,
      };
    }
    return this.realtime;
  }

  /** The trip updates, read at most every 30 s. Never throws. */
  async getRealtime({ force = false } = {}) {
    if (!this.config.realtime) {
      return { fetchedAt: 0, tripUpdates: new Map(), status: REALTIME_STATUS.DISABLED };
    }
    if (!force && this.now() - this.realtime.fetchedAt < REALTIME_TTL_MS) {
      return this.realtime;
    }
    if (!this.pendingRealtime) {
      this.pendingRealtime = this.fetchRealtime().finally(() => {
        this.pendingRealtime = null;
      });
    }
    return this.pendingRealtime;
  }

  // --- Queries ------------------------------------------------------------------

  findStop(key) {
    return this.stops.find((stop) => stop.key === key) ?? null;
  }

  /**
   * Next departures at a followed stop.
   * @param {string} key stop key
   * @param {{ limit?: number, lines?: string[], destination?: string, forceRealtime?: boolean }} [options]
   */
  async departures(key, options = {}) {
    const stop = this.findStop(key);
    if (!stop || !this.timetable) {
      return [];
    }
    this.refreshTimetableIfStale();
    const realtime = await this.getRealtime({ force: options.forceRealtime });
    return nextDepartures(this.timetable, stop.stopIds, {
      now: this.now(),
      tripUpdates: realtime.tripUpdates,
      lines: options.lines ?? this.config.lines,
      destination: options.destination,
      limit: options.limit,
    });
  }

  /** Stops whose name contains `query`, with the lines serving them. */
  async searchStops(query, limit = 8) {
    const { gtfs, allStops } = await this.ensureArchive();
    const matches = searchStopNames(allStops, query, limit);
    const timetable = await loadTimetable(gtfs, new Set(matches.flatMap((match) => match.ids)));
    return matches.map((match) => ({ ...match, lines: linesAt(timetable, match.ids) }));
  }
}
