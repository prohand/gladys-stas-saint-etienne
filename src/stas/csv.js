// -----------------------------------------------------------------------------
// Streaming CSV reader for the GTFS files (RFC 4180: quoted fields, doubled
// quotes). stop_times.txt holds more than a million rows: it is read line by
// line, never loaded whole.
// -----------------------------------------------------------------------------

import { createInterface } from 'node:readline';

/** Split one CSV line into its fields. */
export function parseCsvLine(line) {
  const fields = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      fields.push(field);
      field = '';
    } else {
      field += char;
    }
  }
  fields.push(field);
  return fields;
}

/**
 * Read a CSV stream as objects keyed by the header names.
 * @param {import('node:stream').Readable} stream
 * @returns {AsyncGenerator<Record<string, string>>}
 */
export async function* readCsv(stream) {
  const lines = createInterface({ input: stream.setEncoding('utf8'), crlfDelay: Infinity });
  let header;
  for await (const rawLine of lines) {
    if (!rawLine.trim()) {
      continue;
    }
    if (!header) {
      // The STAS files start with a UTF-8 byte order mark.
      header = parseCsvLine(rawLine.replace(/^\uFEFF/, '')).map((name) => name.trim());
      continue;
    }
    const values = parseCsvLine(rawLine);
    const row = {};
    for (let i = 0; i < header.length; i += 1) {
      row[header[i]] = values[i] ?? '';
    }
    yield row;
  }
}
