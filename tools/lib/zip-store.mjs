import {
  createReadStream,
  createWriteStream,
  lstatSync,
  mkdirSync,
  openSync,
  closeSync,
  readSync,
  readdirSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { open } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { createInflateRaw } from 'node:zlib';

const UTF8_FLAG = 0x0800;
const STORE_METHOD = 0;
const DEFLATE_METHOD = 8;
const MAX_ZIP32 = 0xffffffff;

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  }
  return value >>> 0;
});

function updateCrc(value, buffer) {
  let crc = value;
  for (const byte of buffer) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return crc >>> 0;
}

function zipDate(date) {
  const year = Math.max(date.getFullYear(), 1980);
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

function localHeader(entry) {
  const name = Buffer.from(entry.name, 'utf8');
  const header = Buffer.alloc(30 + name.length);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(UTF8_FLAG, 6);
  header.writeUInt16LE(STORE_METHOD, 8);
  header.writeUInt16LE(entry.time, 10);
  header.writeUInt16LE(entry.day, 12);
  header.writeUInt32LE(entry.crc, 14);
  header.writeUInt32LE(entry.size, 18);
  header.writeUInt32LE(entry.size, 22);
  header.writeUInt16LE(name.length, 26);
  header.writeUInt16LE(0, 28);
  name.copy(header, 30);
  return header;
}

function centralHeader(entry) {
  const name = Buffer.from(entry.name, 'utf8');
  const header = Buffer.alloc(46 + name.length);
  const mode = entry.directory ? 0o40755 : 0o100644;
  header.writeUInt32LE(0x02014b50, 0);
  header.writeUInt16LE(0x031e, 4);
  header.writeUInt16LE(20, 6);
  header.writeUInt16LE(UTF8_FLAG, 8);
  header.writeUInt16LE(STORE_METHOD, 10);
  header.writeUInt16LE(entry.time, 12);
  header.writeUInt16LE(entry.day, 14);
  header.writeUInt32LE(entry.crc, 16);
  header.writeUInt32LE(entry.size, 20);
  header.writeUInt32LE(entry.size, 24);
  header.writeUInt16LE(name.length, 28);
  header.writeUInt16LE(0, 30);
  header.writeUInt16LE(0, 32);
  header.writeUInt16LE(0, 34);
  header.writeUInt16LE(0, 36);
  header.writeUInt32LE((mode << 16) >>> 0, 38);
  header.writeUInt32LE(entry.offset, 42);
  name.copy(header, 46);
  return header;
}

function endRecord(entryCount, centralSize, centralOffset) {
  const record = Buffer.alloc(22);
  record.writeUInt32LE(0x06054b50, 0);
  record.writeUInt16LE(0, 4);
  record.writeUInt16LE(0, 6);
  record.writeUInt16LE(entryCount, 8);
  record.writeUInt16LE(entryCount, 10);
  record.writeUInt32LE(centralSize, 12);
  record.writeUInt32LE(centralOffset, 16);
  record.writeUInt16LE(0, 20);
  return record;
}

function collectEntries(rootDir, rootName, exclude) {
  const entries = [];
  const visit = (fullPath, name) => {
    const info = lstatSync(fullPath);
    if (info.isSymbolicLink()) {
      throw new Error(`不支持打包符号链接：${name}`);
    }
    const normalizedName = info.isDirectory() ? `${name.replace(/\/$/, '')}/` : name;
    if (exclude(normalizedName)) {
      return;
    }
    entries.push({ fullPath, name: normalizedName, directory: info.isDirectory(), info });
    if (info.isDirectory()) {
      for (const child of readdirSync(fullPath).sort()) {
        visit(join(fullPath, child), `${normalizedName}${child}`);
      }
    }
  };
  visit(rootDir, rootName);
  return entries;
}

export async function createStoredZip({ sourceDir, rootName, outputPath, exclude = () => false }) {
  const entries = collectEntries(sourceDir, rootName, exclude);
  const handle = await open(outputPath, 'wx');
  let offset = 0;
  let exportError = false;
  const centralEntries = [];
  const write = async (buffer, position = offset) => {
    await handle.write(buffer, 0, buffer.length, position);
    if (position === offset) {
      offset += buffer.length;
    }
  };
  try {
    for (const sourceEntry of entries) {
      const dateParts = zipDate(sourceEntry.info.mtime);
      const entry = {
        name: sourceEntry.name,
        directory: sourceEntry.directory,
        crc: 0,
        size: sourceEntry.directory ? 0 : sourceEntry.info.size,
        offset,
        ...dateParts,
      };
      if (entry.size > MAX_ZIP32) {
        throw new Error(`单个文件超过 ZIP32 支持范围：${entry.name}`);
      }
      const headerPosition = offset;
      await write(localHeader(entry));
      if (!entry.directory) {
        let crc = 0xffffffff;
        for await (const chunk of createReadStream(sourceEntry.fullPath)) {
          crc = updateCrc(crc, chunk);
          await write(chunk);
        }
        entry.crc = (crc ^ 0xffffffff) >>> 0;
        await write(localHeader(entry), headerPosition);
      }
      centralEntries.push(entry);
      if (offset > MAX_ZIP32) {
        throw new Error('压缩包超过 4 GB；请拆分素材后重新导出。');
      }
    }
    const centralOffset = offset;
    for (const entry of centralEntries) {
      await write(centralHeader(entry));
    }
    const centralSize = offset - centralOffset;
    if (centralEntries.length > 0xffff || centralSize > MAX_ZIP32) {
      throw new Error('文件数量或索引过大，无法导出 ZIP32 压缩包。');
    }
    await write(endRecord(centralEntries.length, centralSize, centralOffset));
  } catch (error) {
    exportError = true;
    throw error;
  } finally {
    await handle.close();
    if (exportError) {
      try {
        unlinkSync(outputPath);
      } catch {
        // Keep the original export error when cleanup is unavailable.
      }
    }
  }
}

function readChunk(fd, length, position) {
  const buffer = Buffer.alloc(length);
  const count = readSync(fd, buffer, 0, length, position);
  if (count !== length) {
    throw new Error('ZIP 文件不完整。');
  }
  return buffer;
}

function findEndRecord(fd, fileSize) {
  const length = Math.min(fileSize, 65557);
  const tail = readChunk(fd, length, fileSize - length);
  for (let index = length - 22; index >= 0; index -= 1) {
    if (tail.readUInt32LE(index) === 0x06054b50) {
      return tail.subarray(index, index + 22);
    }
  }
  throw new Error('未找到 ZIP 索引。');
}

export function readZipEntries(archivePath) {
  const fd = openSync(archivePath, 'r');
  try {
    const end = findEndRecord(fd, statSync(archivePath).size);
    const count = end.readUInt16LE(10);
    const centralSize = end.readUInt32LE(12);
    const centralOffset = end.readUInt32LE(16);
    const directory = readChunk(fd, centralSize, centralOffset);
    const entries = [];
    let position = 0;
    for (let index = 0; index < count; index += 1) {
      if (directory.readUInt32LE(position) !== 0x02014b50) {
        throw new Error('ZIP 文件索引损坏。');
      }
      const flags = directory.readUInt16LE(position + 8);
      const method = directory.readUInt16LE(position + 10);
      const crc = directory.readUInt32LE(position + 16);
      const compressedSize = directory.readUInt32LE(position + 20);
      const size = directory.readUInt32LE(position + 24);
      const nameLength = directory.readUInt16LE(position + 28);
      const extraLength = directory.readUInt16LE(position + 30);
      const commentLength = directory.readUInt16LE(position + 32);
      const externalAttributes = directory.readUInt32LE(position + 38);
      const offset = directory.readUInt32LE(position + 42);
      const name = directory.subarray(position + 46, position + 46 + nameLength).toString(
        flags & UTF8_FLAG ? 'utf8' : 'latin1',
      );
      entries.push({
        name,
        method,
        crc,
        compressedSize,
        size,
        offset,
        symlink: ((externalAttributes >>> 16) & 0xf000) === 0xa000,
      });
      position += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
  } finally {
    closeSync(fd);
  }
}

function safeTarget(destination, name, requiredRoot) {
  const normalized = name.replaceAll('\\', '/');
  const parts = normalized.split('/');
  if (
    normalized.startsWith('/')
    || /^[A-Za-z]:\//.test(normalized)
    || parts.includes('..')
    || (requiredRoot && !(normalized === `${requiredRoot}/` || normalized.startsWith(`${requiredRoot}/`)))
  ) {
    throw new Error(`ZIP 包含不安全或不支持的路径：${name}`);
  }
  const output = resolve(destination, ...parts.filter(Boolean));
  const root = resolve(destination);
  if (output !== root && !output.startsWith(`${root}${sep}`)) {
    throw new Error(`ZIP 路径超出目标目录：${name}`);
  }
  return output;
}

class VerifyEntry extends Transform {
  constructor(entry) {
    super();
    this.entry = entry;
    this.crc = 0xffffffff;
    this.size = 0;
  }

  _transform(chunk, encoding, callback) {
    this.crc = updateCrc(this.crc, chunk);
    this.size += chunk.length;
    callback(null, chunk);
  }

  _flush(callback) {
    const crc = (this.crc ^ 0xffffffff) >>> 0;
    if (crc !== this.entry.crc || this.size !== this.entry.size) {
      callback(new Error(`ZIP 内容校验失败：${this.entry.name}`));
      return;
    }
    callback();
  }
}

export async function extractZip({ archivePath, destination, requiredRoot = null }) {
  const entries = readZipEntries(archivePath);
  if (entries.length === 0) {
    throw new Error('ZIP 压缩包为空。');
  }
  const fd = openSync(archivePath, 'r');
  try {
    for (const entry of entries) {
      if (entry.symlink) {
        throw new Error('ZIP 包含符号链接，无法安全导入。');
      }
      if (![STORE_METHOD, DEFLATE_METHOD].includes(entry.method)) {
        throw new Error(`ZIP 使用了不支持的压缩方式：${entry.name}`);
      }
      const target = safeTarget(destination, entry.name, requiredRoot);
      if (entry.name.endsWith('/')) {
        mkdirSync(target, { recursive: true });
        continue;
      }
      const header = readChunk(fd, 30, entry.offset);
      if (header.readUInt32LE(0) !== 0x04034b50) {
        throw new Error(`ZIP 文件条目损坏：${entry.name}`);
      }
      const dataOffset = entry.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
      mkdirSync(dirname(target), { recursive: true });
      if (entry.compressedSize === 0 && entry.size === 0) {
        closeSync(openSync(target, 'w'));
        continue;
      }
      const input = createReadStream(archivePath, {
        start: dataOffset,
        end: dataOffset + entry.compressedSize - 1,
      });
      const verifier = new VerifyEntry(entry);
      if (entry.method === DEFLATE_METHOD) {
        await pipeline(input, createInflateRaw(), verifier, createWriteStream(target));
      } else {
        await pipeline(input, verifier, createWriteStream(target));
      }
    }
  } finally {
    closeSync(fd);
  }
}
