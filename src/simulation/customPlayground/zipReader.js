/**
 * Lightweight pure-JS ZIP archive unpacker supporting Stored (0) and Deflate (8)
 * via standard Web Compression Streams (`DecompressionStream('deflate-raw')`).
 */

export function normalizeUploadedPath(rawPath) {
  if (typeof rawPath !== 'string') {
    return '';
  }
  let normalized = rawPath.replace(/\\/g, '/').trim();
  // Strip Windows drive prefix or leading slashes
  normalized = normalized.replace(/^[A-Za-z]:/, '').replace(/^\/+/, '');
  const parts = [];
  for (const seg of normalized.split('/')) {
    if (!seg || seg === '.') {
      continue;
    }
    if (seg === '..' || seg.includes('\0')) {
      throw new Error(`Unsafe archive path rejected: ${rawPath}`);
    }
    parts.push(seg);
  }
  return parts.join('/');
}

function getFileExtension(filePath) {
  const base = filePath.split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot >= 0 ? base.slice(dot + 1).toLowerCase() : '';
}

function shouldSkipZipEntry(path) {
  if (!path || path.endsWith('/')) {
    return true;
  }
  const segments = path.split('/');
  if (segments.some((s) => s === '__MACOSX' || s === '.DS_Store' || s.startsWith('._'))) {
    return true;
  }
  return false;
}

function stripCommonRootDirectory(entries) {
  if (entries.length === 0) {
    return entries;
  }
  const firstSlash = entries[0].path.indexOf('/');
  if (firstSlash <= 0) {
    return entries;
  }
  const candidatePrefix = entries[0].path.slice(0, firstSlash + 1);
  const allSharePrefix = entries.every((e) => e.path.startsWith(candidatePrefix));
  if (!allSharePrefix) {
    return entries;
  }
  return entries.map((e) => {
    const stripped = e.path.slice(candidatePrefix.length);
    return {
      ...e,
      path: stripped,
      name: stripped.split('/').pop() ?? e.name
    };
  });
}

async function inflateRawBytes(compressed) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('Browser does not support DecompressionStream for compressed ZIP entries');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(compressed).then(() => writer.close());
  const reader = ds.readable.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  await writePromise;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function findEocdOffset(view, byteLength) {
  const minOffset = Math.max(0, byteLength - 65557);
  for (let i = byteLength - 22; i >= minOffset; i--) {
    if (
      view.getUint8(i) === 0x50
      && view.getUint8(i + 1) === 0x4b
      && view.getUint8(i + 2) === 0x05
      && view.getUint8(i + 3) === 0x06
    ) {
      return i;
    }
  }
  return -1;
}

/**
 * Unpack a ZIP archive buffer into normalized file entries.
 * @param {Uint8Array | ArrayBuffer} input
 * @returns {Promise<Array<{ path: string, name: string, bytes: Uint8Array, size: number, ext: string }>>}
 */
export async function unpackZipBytes(input) {
  const raw = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const eocdOffset = findEocdOffset(view, raw.byteLength);
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP file: End of Central Directory signature not found');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);
  if (centralDirOffset >= raw.byteLength) {
    throw new Error('Invalid ZIP file: Central Directory offset out of range');
  }

  const textDecoder = new TextDecoder('utf-8');
  const rawEntries = [];
  let cursor = centralDirOffset;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > raw.byteLength || view.getUint32(cursor, true) !== 0x02014b50) {
      throw new Error('Invalid ZIP file: malformed Central Directory header');
    }
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const rawName = textDecoder.decode(raw.subarray(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    if (rawName.endsWith('/')) {
      continue;
    }
    const normalizedPath = normalizeUploadedPath(rawName);
    if (shouldSkipZipEntry(normalizedPath)) {
      continue;
    }

    if (flags & 0x0001) {
      throw new Error(`Encrypted ZIP entry is not supported: ${normalizedPath}`);
    }
    if (localHeaderOffset + 30 > raw.byteLength || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new Error(`Corrupted local file header for ZIP entry: ${normalizedPath}`);
    }

    const lhNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lhExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > raw.byteLength) {
      throw new Error(`Truncated ZIP entry data: ${normalizedPath}`);
    }

    const compressedSlice = raw.subarray(dataStart, dataEnd);
    let bytes;
    if (method === 0) {
      bytes = new Uint8Array(compressedSlice);
    } else if (method === 8) {
      bytes = await inflateRawBytes(compressedSlice);
    } else {
      throw new Error(`Unsupported ZIP compression method (${method}) for ${normalizedPath}`);
    }

    if (uncompressedSize !== 0xffffffff && bytes.byteLength !== uncompressedSize) {
      // Allow mismatch only if ZIP64 marker wasn't used; otherwise verify integrity
      throw new Error(`ZIP size mismatch for ${normalizedPath}: expected ${uncompressedSize}, got ${bytes.byteLength}`);
    }

    rawEntries.push({
      path: normalizedPath,
      name: normalizedPath.split('/').pop() ?? normalizedPath,
      bytes,
      size: bytes.byteLength,
      ext: getFileExtension(normalizedPath)
    });
  }

  return stripCommonRootDirectory(rawEntries);
}
