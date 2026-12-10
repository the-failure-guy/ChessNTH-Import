/**
 * Zero-dependency, hardened .tar.gz extractor for GitHub commit tarballs.
 * Supports POSIX USTAR, PAX extended headers ('x'/'g'), and GNU LongLink ('L'),
 * while blocking path traversal, symlinks/hardlinks, and decompression bombs.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const TAR_BLOCK_SIZE = 512;
const DEFAULT_MAX_DECOMPRESSED_BYTES = 80 * 1024 * 1024; // 80 MB
const DEFAULT_MAX_EXTRACTED_BYTES = 50 * 1024 * 1024; // 50 MB
const DEFAULT_MAX_FILES = 2500;

function gunzipBounded(gzBuffer, maxBytes) {
  return new Promise((resolve, reject) => {
    const gunzip = zlib.createGunzip();
    const chunks = [];
    let total = 0;
    let settled = false;

    const fail = err => {
      if (settled) return;
      settled = true;
      gunzip.destroy();
      reject(err);
    };

    gunzip.on('data', chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        fail(new Error(`Archive exceeds maximum decompressed size (${maxBytes} bytes).`));
        return;
      }
      chunks.push(chunk);
    });
    gunzip.on('error', err => fail(new Error(`Failed to decompress gzip archive: ${err.message}`)));
    gunzip.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, total));
    });

    gunzip.end(gzBuffer);
  });
}

function isZeroBlock(buf, offset) {
  const end = Math.min(buf.length, offset + TAR_BLOCK_SIZE);
  for (let i = offset; i < end; i++) {
    if (buf[i] !== 0) return false;
  }
  return true;
}

function readCString(buf, start, length) {
  let end = start;
  const max = Math.min(buf.length, start + length);
  while (end < max && buf[end] !== 0) end++;
  return buf.subarray(start, end).toString('utf8');
}

function parseTarNumber(buf, start, length) {
  if (start >= buf.length) return 0;
  // GNU base-256 binary encoding (high bit set)
  if ((buf[start] & 0x80) !== 0) {
    let val = 0;
    const negative = (buf[start] & 0x40) !== 0;
    if (negative) return -1;
    val = buf[start] & 0x7f;
    for (let i = 1; i < length; i++) {
      val = val * 256 + buf[start + i];
    }
    return val;
  }
  const str = readCString(buf, start, length).trim();
  if (!str) return 0;
  const parsed = parseInt(str, 8);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : -1;
}

function verifyHeaderChecksum(buf, offset) {
  const stored = parseTarNumber(buf, offset + 148, 8);
  if (stored < 0) return false;
  let unsignedSum = 0;
  let signedSum = 0;
  for (let i = 0; i < TAR_BLOCK_SIZE; i++) {
    const byte = i >= 148 && i < 156 ? 0x20 : buf[offset + i];
    unsignedSum += byte;
    signedSum += byte > 127 ? byte - 256 : byte;
  }
  return stored === unsignedSum || stored === signedSum;
}

function parsePaxRecords(dataBuf) {
  const out = {};
  let pos = 0;
  while (pos < dataBuf.length) {
    const spaceIdx = dataBuf.indexOf(0x20, pos);
    if (spaceIdx === -1) break;
    const lenStr = dataBuf.subarray(pos, spaceIdx).toString('ascii');
    const recLen = parseInt(lenStr, 10);
    if (!Number.isFinite(recLen) || recLen <= 0 || pos + recLen > dataBuf.length) break;
    const recordBuf = dataBuf.subarray(spaceIdx + 1, pos + recLen);
    // Strip trailing newline
    const end = recordBuf.length > 0 && recordBuf[recordBuf.length - 1] === 0x0a ? recordBuf.length - 1 : recordBuf.length;
    const recStr = recordBuf.subarray(0, end).toString('utf8');
    const eqIdx = recStr.indexOf('=');
    if (eqIdx > 0) {
      out[recStr.slice(0, eqIdx)] = recStr.slice(eqIdx + 1);
    }
    pos += recLen;
  }
  return out;
}

function sanitizeArchivePath(rawPath, stripComponents = 1) {
  if (typeof rawPath !== 'string') throw new Error('Invalid tar entry path.');
  if (rawPath.includes('\0')) throw new Error('Tar entry path contains null byte.');
  const normalized = rawPath.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!normalized) return '';
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    throw new Error(`Unsafe absolute path in archive: ${rawPath}`);
  }
  const rawSegments = normalized.split('/').filter(seg => seg.length > 0 && seg !== '.');
  for (const seg of rawSegments) {
    if (seg === '..') {
      throw new Error(`Path traversal detected in archive: ${rawPath}`);
    }
  }
  const stripped = stripComponents > 0 ? rawSegments.slice(stripComponents) : rawSegments;
  if (!stripped.length) return '';
  for (const seg of stripped) {
    if (seg === '..' || /^[A-Za-z]:/.test(seg)) {
      throw new Error(`Unsafe relative segment in archive: ${rawPath}`);
    }
  }
  return stripped.join('/');
}

/** Default runtime filter matching package.json build.files for HuuDuyChess Studio. */
export function isRuntimeAppEntry(relPath) {
  if (!relPath) return false;
  if (relPath === 'package.json') return true;
  if (relPath.startsWith('src/') || relPath === 'src') return true;
  if (relPath.startsWith('vendor/') || relPath === 'vendor') return true;
  if (relPath.startsWith('assets/') || relPath === 'assets') return true;
  return false;
}

/**
 * Extracts a .tar.gz buffer into destDir with strict path-traversal and size defenses.
 */
export async function extractTarGzBuffer(
  gzBuffer,
  destDir,
  {
    stripComponents = 1,
    filter = null,
    maxDecompressedBytes = DEFAULT_MAX_DECOMPRESSED_BYTES,
    maxExtractedBytes = DEFAULT_MAX_EXTRACTED_BYTES,
    maxFiles = DEFAULT_MAX_FILES,
  } = {},
) {
  if (!Buffer.isBuffer(gzBuffer) || gzBuffer.length === 0) {
    throw new Error('Archive buffer is empty.');
  }

  const tarBuf = await gunzipBounded(gzBuffer, maxDecompressedBytes);
  if (tarBuf.length < TAR_BLOCK_SIZE) {
    throw new Error('Corrupt or truncated tar archive.');
  }

  const resolvedDest = path.resolve(destDir);
  const destPrefix = resolvedDest.endsWith(path.sep) ? resolvedDest : resolvedDest + path.sep;
  fs.mkdirSync(resolvedDest, { recursive: true });

  let offset = 0;
  let fileCount = 0;
  let extractedBytes = 0;
  let nextPax = null;
  let nextGnuLongName = null;
  const extractedFiles = [];

  while (offset + TAR_BLOCK_SIZE <= tarBuf.length) {
    if (isZeroBlock(tarBuf, offset)) {
      offset += TAR_BLOCK_SIZE;
      continue;
    }

    if (!verifyHeaderChecksum(tarBuf, offset)) {
      throw new Error(`Invalid tar header checksum at byte offset ${offset}.`);
    }

    const namePart = readCString(tarBuf, offset, 100);
    const magic = readCString(tarBuf, offset + 257, 6);
    const prefixPart = magic.startsWith('ustar') ? readCString(tarBuf, offset + 345, 155) : '';
    let rawName = prefixPart ? `${prefixPart}/${namePart}` : namePart;
    let size = parseTarNumber(tarBuf, offset + 124, 12);
    const typeFlagByte = tarBuf[offset + 156];
    const typeFlag = typeFlagByte === 0 ? '0' : String.fromCharCode(typeFlagByte);

    if (size < 0) {
      throw new Error(`Invalid tar entry size for "${rawName}".`);
    }

    const isMetaEntry = typeFlag === 'x' || typeFlag === 'g' || typeFlag === 'L';
    if (!isMetaEntry && nextPax && typeof nextPax.size === 'string') {
      const paxSize = Number(nextPax.size);
      if (Number.isFinite(paxSize) && paxSize >= 0) size = paxSize;
    }

    const dataStart = offset + TAR_BLOCK_SIZE;
    const dataEnd = dataStart + size;
    if (dataEnd > tarBuf.length) {
      throw new Error(`Truncated tar archive while reading "${rawName}".`);
    }
    const nextOffset = dataStart + Math.ceil(size / TAR_BLOCK_SIZE) * TAR_BLOCK_SIZE;

    // PAX extended header for next entry
    if (typeFlag === 'x') {
      nextPax = parsePaxRecords(tarBuf.subarray(dataStart, dataEnd));
      offset = nextOffset;
      continue;
    }
    // PAX global header (e.g., GitHub pax_global_header containing commit comment)
    if (typeFlag === 'g') {
      offset = nextOffset;
      continue;
    }
    // GNU LongLink path for next entry
    if (typeFlag === 'L') {
      nextGnuLongName = readCString(tarBuf, dataStart, size);
      offset = nextOffset;
      continue;
    }

    if (nextGnuLongName) {
      rawName = nextGnuLongName;
      nextGnuLongName = null;
    }
    if (nextPax) {
      if (typeof nextPax.path === 'string' && nextPax.path) rawName = nextPax.path;
      nextPax = null;
    }

    const relPath = sanitizeArchivePath(rawName, stripComponents);
    offset = nextOffset;

    if (!relPath) continue;
    if (typeof filter === 'function' && !filter(relPath, typeFlag)) continue;

    // Block symlinks, hardlinks, and special device entries inside extracted output
    if (typeFlag === '1' || typeFlag === '2' || typeFlag === '3' || typeFlag === '4' || typeFlag === '6') {
      throw new Error(`Disallowed link or special tar entry "${relPath}" (type '${typeFlag}').`);
    }

    const targetPath = path.resolve(resolvedDest, ...relPath.split('/'));
    if (targetPath !== resolvedDest && !targetPath.startsWith(destPrefix)) {
      throw new Error(`Extracted path escapes destination directory: ${relPath}`);
    }

    if (typeFlag === '5') {
      fs.mkdirSync(targetPath, { recursive: true });
      continue;
    }

    if (typeFlag === '0') {
      fileCount += 1;
      if (fileCount > maxFiles) {
        throw new Error(`Archive exceeds maximum allowed file count (${maxFiles}).`);
      }
      extractedBytes += size;
      if (extractedBytes > maxExtractedBytes) {
        throw new Error(`Archive exceeds maximum extracted size (${maxExtractedBytes} bytes).`);
      }
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, tarBuf.subarray(dataStart, dataStart + size));
      extractedFiles.push(relPath);
    }
  }

  return {
    fileCount,
    extractedBytes,
    files: extractedFiles,
  };
}

export async function extractTarGzFile(filePath, destDir, options = {}) {
  const gzBuffer = await fs.promises.readFile(filePath);
  return extractTarGzBuffer(gzBuffer, destDir, options);
}
