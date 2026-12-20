import fs from 'node:fs/promises';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50;

const DEFAULT_MAX_ENTRY_BYTES = 128 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_BYTES = 512 * 1024 * 1024;

export interface ZipEntryInfo {
  name: string;
  method: number;
  flags: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  dataOffset: number;
  isDirectory: boolean;
}

export interface ExtractedZipEntry {
  name: string;
  data: Buffer;
}

export interface ExtractZipOptions {
  maxEntryBytes?: number;
  maxTotalBytes?: number;
  filter?: (entryName: string) => boolean;
}

export function sanitizeZipEntryPath(rawName: string): string {
  if (!rawName || rawName.includes('\0')) {
    throw new Error(`Invalid ZIP entry path "${rawName}"`);
  }
  const normalized = rawName.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    throw new Error(`Unsafe absolute ZIP entry path "${rawName}"`);
  }
  const parts = normalized.split('/').filter((seg) => seg.length > 0 && seg !== '.');
  for (const seg of parts) {
    if (seg === '..') {
      throw new Error(`Unsafe path-traversal ZIP entry "${rawName}"`);
    }
  }
  if (parts.length === 0) {
    throw new Error(`Empty ZIP entry path "${rawName}"`);
  }
  return parts.join('/');
}

function findEocdOffset(buf: Buffer): number {
  if (buf.length < 22) {
    throw new Error('Invalid ZIP buffer: smaller than minimum EOCD header (22 bytes)');
  }
  const minOffset = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIGNATURE) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        return i;
      }
    }
  }
  // Fallback if archive has trailing bytes after comment
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIGNATURE) {
      return i;
    }
  }
  throw new Error('Invalid ZIP archive: End of Central Directory record not found');
}

export function listZipEntries(zipBuffer: Buffer): ZipEntryInfo[] {
  const eocdOffset = findEocdOffset(zipBuffer);
  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdSize = zipBuffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  if (
    totalEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    throw new Error('ZIP64 archives are not supported by built-in ZIP extractor');
  }
  if (cdOffset + cdSize > zipBuffer.length) {
    throw new Error('Invalid ZIP archive: Central Directory extends past end of buffer');
  }

  const entries: ZipEntryInfo[] = [];
  let cursor = cdOffset;
  const cdEnd = cdOffset + cdSize;

  for (let i = 0; i < totalEntries && cursor < cdEnd; i++) {
    if (cursor + 46 > zipBuffer.length) {
      throw new Error('Truncated ZIP Central Directory header');
    }
    const sig = zipBuffer.readUInt32LE(cursor);
    if (sig !== CENTRAL_DIR_SIGNATURE) {
      throw new Error(`Invalid ZIP Central Directory signature at offset ${cursor}: 0x${sig.toString(16)}`);
    }

    const flags = zipBuffer.readUInt16LE(cursor + 8);
    const method = zipBuffer.readUInt16LE(cursor + 10);
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(cursor + 24);
    const fileNameLength = zipBuffer.readUInt16LE(cursor + 28);
    const extraFieldLength = zipBuffer.readUInt16LE(cursor + 30);
    const commentLength = zipBuffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + fileNameLength;
    if (nameEnd + extraFieldLength + commentLength > zipBuffer.length) {
      throw new Error('Truncated ZIP Central Directory entry');
    }

    const rawName = zipBuffer.subarray(nameStart, nameEnd).toString('utf8');
    cursor = nameEnd + extraFieldLength + commentLength;

    const isDirectory = rawName.endsWith('/') || rawName.endsWith('\\');
    if (isDirectory) {
      // Still validate path safety for directory entries
      const stripped = rawName.replace(/[\\/]+$/, '');
      if (stripped.length > 0) {
        sanitizeZipEntryPath(stripped);
      }
      entries.push({
        name: stripped ? `${sanitizeZipEntryPath(stripped)}/` : '',
        method,
        flags,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
        dataOffset: localHeaderOffset,
        isDirectory: true,
      });
      continue;
    }

    const safeName = sanitizeZipEntryPath(rawName);
    if (localHeaderOffset + 30 > zipBuffer.length) {
      throw new Error(`Invalid ZIP Local File Header offset for "${safeName}"`);
    }
    const lfhSig = zipBuffer.readUInt32LE(localHeaderOffset);
    if (lfhSig !== LOCAL_FILE_HEADER_SIGNATURE) {
      throw new Error(
        `Invalid ZIP Local File Header signature for "${safeName}" at ${localHeaderOffset}: 0x${lfhSig.toString(16)}`,
      );
    }

    // Compute payload offset from Local File Header's own fileNameLength and extraFieldLength
    const lfhFileNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const lfhExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataOffset = localHeaderOffset + 30 + lfhFileNameLen + lfhExtraLen;

    if (dataOffset + compressedSize > zipBuffer.length) {
      throw new Error(`Truncated ZIP entry data for "${safeName}"`);
    }

    entries.push({
      name: safeName,
      method,
      flags,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      dataOffset,
      isDirectory: false,
    });
  }

  return entries;
}

function decompressEntry(
  zipBuffer: Buffer,
  entry: ZipEntryInfo,
  maxEntryBytes: number,
): Buffer {
  if ((entry.flags & 0x0001) !== 0) {
    throw new Error(`Encrypted ZIP entry "${entry.name}" is not supported`);
  }
  if (entry.uncompressedSize > maxEntryBytes) {
    throw new Error(
      `ZIP entry "${entry.name}" uncompressed size (${entry.uncompressedSize} bytes) exceeds limit (${maxEntryBytes} bytes)`,
    );
  }

  const compressedSlice = zipBuffer.subarray(
    entry.dataOffset,
    entry.dataOffset + entry.compressedSize,
  );

  if (entry.method === 0) {
    return Buffer.from(compressedSlice);
  }
  if (entry.method === 8) {
    const maxOutputLength = Math.min(
      maxEntryBytes,
      Math.max(entry.uncompressedSize, 64 * 1024 * 1024),
    );
    const inflated = inflateRawSync(compressedSlice, { maxOutputLength });
    return Buffer.from(inflated);
  }
  throw new Error(
    `Unsupported ZIP compression method ${entry.method} for entry "${entry.name}" (expected 0=stored or 8=deflate)`,
  );
}

export function extractZipEntries(
  zipBuffer: Buffer,
  options: ExtractZipOptions = {},
): ExtractedZipEntry[] {
  const maxEntryBytes = options.maxEntryBytes ?? DEFAULT_MAX_ENTRY_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  const entries = listZipEntries(zipBuffer);

  const out: ExtractedZipEntry[] = [];
  let totalBytes = 0;

  for (const entry of entries) {
    if (entry.isDirectory) continue;
    if (options.filter && !options.filter(entry.name)) continue;

    const data = decompressEntry(zipBuffer, entry, maxEntryBytes);
    totalBytes += data.length;
    if (totalBytes > maxTotalBytes) {
      throw new Error(
        `Extracted ZIP total size (${totalBytes} bytes) exceeds limit (${maxTotalBytes} bytes)`,
      );
    }
    out.push({ name: entry.name, data });
  }

  return out;
}

export function extractZipToMap(
  zipBuffer: Buffer,
  options: ExtractZipOptions = {},
): Map<string, Buffer> {
  const map = new Map<string, Buffer>();
  for (const entry of extractZipEntries(zipBuffer, options)) {
    map.set(entry.name, entry.data);
  }
  return map;
}

export async function extractZipToDir(
  zipBuffer: Buffer,
  destDir: string,
  options: ExtractZipOptions = {},
): Promise<string[]> {
  const resolvedDest = path.resolve(destDir);
  await fs.mkdir(resolvedDest, { recursive: true });

  const extracted = extractZipEntries(zipBuffer, options);
  const writtenPaths: string[] = [];

  for (const entry of extracted) {
    const targetPath = path.resolve(resolvedDest, entry.name);
    if (
      targetPath !== resolvedDest &&
      !targetPath.startsWith(resolvedDest + path.sep)
    ) {
      throw new Error(`Unsafe ZIP extraction target outside destination: "${entry.name}"`);
    }
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, entry.data);
    writtenPaths.push(targetPath);
  }

  return writtenPaths;
}
