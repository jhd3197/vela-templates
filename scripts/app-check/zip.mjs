/* Read and write the plain ZIP files Vela installs. Nothing is extracted to disk. */
import zlib from 'node:zlib';

export const MAX_BYTES = 32 * 1024 * 1024;
export const MAX_FILES = 2048;

export class PackageProblem extends Error {
  constructor(code, file, expected, actual, hint) {
    super(`${file || 'package'}: expected ${expected}, found ${actual}`);
    Object.assign(this, { code, file, expected, actual, hint });
  }
}

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** Why a name cannot be unpacked on every system Vela runs on, or null. */
export function nameProblem(name) {
  if (!name || name.startsWith('/')) return 'it is empty or absolute';
  if (/[\\:]/.test(name)) return 'it has a backslash or colon';
  for (const part of name.split('/')) {
    if (!part) return 'it has an empty folder name';
    if (part === '.' || part === '..') return 'it steps out of the package';
    if (/[ .]$/.test(part)) return 'a part ends with a space or full stop, which Windows drops';
    if (RESERVED.test(part)) return `"${part}" is reserved by Windows`;
    if (/[\u0000-\u001f]/.test(part)) return 'it has a control character';
  }
  return null;
}

let table;
function crc32(data) {
  if (zlib.crc32) return zlib.crc32(data);
  table ||= Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  let crc = 0xffffffff;
  for (const byte of data) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Every file in a ZIP as [{name, data}], or a PackageProblem that says why not. */
export function readZip(bytes) {
  const refuse = (code, file, expected, actual, hint) => { throw new PackageProblem(code, file, expected, actual, hint); };
  if (bytes.length > MAX_BYTES) refuse('archive-too-large', null, 'at most 32 MiB', `${(bytes.length / 1048576).toFixed(1)} MiB`, 'Remove build output, sources and large media.');
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65557); at--)
    if (bytes.readUInt32LE(at) === 0x06054b50) { end = at; break; }
  if (end < 0) refuse('not-a-zip', null, 'a ZIP file', 'something else', 'Build it with vela-app pack.');
  const count = bytes.readUInt16LE(end + 10);
  const start = bytes.readUInt32LE(end + 16);
  if (bytes.readUInt16LE(end + 4) || count === 0xffff || start === 0xffffffff) refuse('zip-kind', null, 'one ordinary ZIP file', 'a split or ZIP64 archive');
  if (count > MAX_FILES) refuse('too-many-files', null, `at most ${MAX_FILES} entries`, `${count} entries`, 'Leave dependencies and sources out of the package.');

  const files = [], seen = new Map();
  let at = start, total = 0;
  for (let index = 0; index < count; index++) {
    if (at + 46 > end || bytes.readUInt32LE(at) !== 0x02014b50) refuse('zip-damaged', null, 'a complete ZIP directory', 'a damaged one');
    const system = bytes[at + 5], flags = bytes.readUInt16LE(at + 8), method = bytes.readUInt16LE(at + 10);
    const crc = bytes.readUInt32LE(at + 16), packed = bytes.readUInt32LE(at + 20), size = bytes.readUInt32LE(at + 24);
    const nameLength = bytes.readUInt16LE(at + 28);
    const mode = bytes.readUInt32LE(at + 38) >>> 16, local = bytes.readUInt32LE(at + 42);
    const raw = bytes.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    at += 46 + nameLength + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
    const folder = raw.endsWith('/');
    const name = folder ? raw.slice(0, -1) : raw;
    const problem = nameProblem(name);
    if (problem) refuse('unsafe-name', name, 'a name every system can store', problem, 'Rename the file.');
    if (flags & 1) refuse('encrypted', name, 'readable files', 'an encrypted one');
    if (mode && system === 3 && ![0, 0o100000, 0o040000].includes(mode & 0o170000)) refuse('link', name, 'ordinary files', 'a link or special file', 'Copy the real file into the package.');
    const key = name.toLowerCase();
    if (seen.has(key) && !(folder && seen.get(key) === 'folder')) refuse('name-clash', name, 'names that differ by more than case', 'two entries with one name');
    seen.set(key, folder ? 'folder' : 'file');
    if (folder) continue;
    total += size;
    if (total > MAX_BYTES) refuse('contents-too-large', null, 'at most 32 MiB unpacked', 'more', 'Remove large files.');
    if (local + 30 > start || bytes.readUInt32LE(local) !== 0x04034b50) refuse('zip-damaged', name, 'a complete entry', 'a damaged one');
    const from = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const body = bytes.subarray(from, from + packed);
    let data;
    try {
      data = method === 0 ? Buffer.from(body) : method === 8 ? zlib.inflateRawSync(body, { maxOutputLength: Math.max(size, 1) }) : null;
    } catch { data = undefined; }
    if (data === null) refuse('zip-kind', name, 'stored or deflated files', `compression method ${method}`);
    if (!data || data.length !== size || crc32(data) !== crc) refuse('zip-damaged', name, 'the bytes the archive promises', 'different ones');
    files.push({ name, data });
  }
  for (const { name } of files)
    for (let slash = name.indexOf('/'); slash > 0; slash = name.indexOf('/', slash + 1))
      if (seen.get(name.slice(0, slash).toLowerCase()) === 'file') refuse('name-clash', name, 'a folder', 'a file with the same name');
  return files;
}

/** The same bytes for the same files on every computer: sorted, no times, no owners. */
export function writeZip(files) {
  const locals = [], central = [];
  let offset = 0;
  for (const { name, data } of [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const label = Buffer.from(name, 'utf8');
    const entry = Buffer.alloc(26);
    entry.writeUInt16LE(20, 0);
    entry.writeUInt16LE(0x0800, 2);
    entry.writeUInt16LE(0, 4); // Stored: compressed bytes would depend on the zlib version.
    entry.writeUInt16LE(0, 6);
    entry.writeUInt16LE(0x21, 8); // 1980-01-01
    entry.writeUInt32LE(crc32(data), 10);
    entry.writeUInt32LE(data.length, 14);
    entry.writeUInt32LE(data.length, 18);
    entry.writeUInt16LE(label.length, 22);
    const local = Buffer.concat([Buffer.from('504b0304', 'hex'), entry, label, data]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE((0o100644 << 16) >>> 0, 6);
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.concat([Buffer.from('504b01021403', 'hex'), entry, tail, label]));
    locals.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
