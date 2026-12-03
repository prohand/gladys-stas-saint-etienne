// -----------------------------------------------------------------------------
// Minimal ZIP reader for the GTFS archive.
//
// The GTFS feed is a ZIP of CSV files. Node has no ZIP reader built in, but it
// has the raw DEFLATE decoder ZIP uses: reading the central directory is a
// few lines, which keeps the SDK the integration's only runtime dependency.
// Supports the "stored" (0) and "deflate" (8) methods, which is all a GTFS
// producer writes; ZIP64 archives (> 4 GB) are out of scope.
// -----------------------------------------------------------------------------

import { Readable } from 'node:stream';
import { createInflateRaw } from 'node:zlib';

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_FILE_HEADER = 0x04034b50;
const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;

/** True when the buffer starts like a ZIP archive (a download sanity check). */
export function looksLikeZip(buffer) {
  return buffer.length >= 4 && buffer.readUInt32LE(0) === LOCAL_FILE_HEADER;
}

function findEndOfCentralDirectory(buffer) {
  // The record is 22 bytes, followed by a comment of up to 65535 bytes.
  const lowest = Math.max(0, buffer.length - 22 - 0xffff);
  for (let offset = buffer.length - 22; offset >= lowest; offset -= 1) {
    if (buffer.readUInt32LE(offset) === END_OF_CENTRAL_DIRECTORY) {
      return offset;
    }
  }
  throw new Error('Invalid ZIP archive: end of central directory not found');
}

/**
 * Open a ZIP archive held in memory.
 * @param {Buffer} buffer
 * @returns {{ names: string[], has(name: string): boolean, stream(name: string): Readable }}
 */
export function openZip(buffer) {
  const end = findEndOfCentralDirectory(buffer);
  const count = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16);
  const entries = new Map();
  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(offset) !== CENTRAL_DIRECTORY_ENTRY) {
      throw new Error('Invalid ZIP archive: corrupted central directory');
    }
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localHeader = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    // GTFS files sit at the root, but some producers zip a folder: key the
    // entries by their base name, lower-cased.
    const baseName = name.split('/').pop().toLowerCase();
    if (baseName) {
      entries.set(baseName, { method, compressedSize, localHeader });
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }

  function entryData({ compressedSize, localHeader }) {
    if (buffer.readUInt32LE(localHeader) !== LOCAL_FILE_HEADER) {
      throw new Error('Invalid ZIP archive: corrupted local header');
    }
    // The local header has its own name/extra lengths, which may differ from
    // the central directory's.
    const start =
      localHeader +
      30 +
      buffer.readUInt16LE(localHeader + 26) +
      buffer.readUInt16LE(localHeader + 28);
    return buffer.subarray(start, start + compressedSize);
  }

  return {
    names: [...entries.keys()],
    has(name) {
      return entries.has(name.toLowerCase());
    },
    stream(name) {
      const entry = entries.get(name.toLowerCase());
      if (!entry) {
        throw new Error(`File ${name} not found in the archive`);
      }
      const data = entryData(entry);
      if (entry.method === METHOD_STORED) {
        return Readable.from([data]);
      }
      if (entry.method === METHOD_DEFLATE) {
        return Readable.from([data]).pipe(createInflateRaw());
      }
      throw new Error(`Unsupported ZIP compression method ${entry.method} for ${name}`);
    },
  };
}
