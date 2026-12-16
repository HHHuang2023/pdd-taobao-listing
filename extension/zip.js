const encoder = new TextEncoder();
const decoder = new TextDecoder();
const crcTable = Uint32Array.from({length: 256}, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  return crc;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function buildZip(entries) {
  const chunks = [];
  const index = [];
  let offset = 0;
  let indexBytes = 0;
  for (const [name, contents] of entries) {
    const bytes = typeof contents === 'string' ? encoder.encode(contents) : contents;
    const filename = encoder.encode(name);
    const header = new Uint8Array(30 + filename.length);
    const h = new DataView(header.buffer);
    h.setUint32(0, 0x04034b50, true);
    h.setUint16(4, 20, true);
    h.setUint16(6, 0x800, true);
    h.setUint16(12, 33, true);
    h.setUint32(14, crc32(bytes), true);
    h.setUint32(18, bytes.length, true);
    h.setUint32(22, bytes.length, true);
    h.setUint16(26, filename.length, true);
    header.set(filename, 30);
    const record = new Uint8Array(46 + filename.length);
    const r = new DataView(record.buffer);
    r.setUint32(0, 0x02014b50, true);
    r.setUint16(4, 20, true);
    record.set(header.subarray(4, 28), 6);
    r.setUint32(42, offset, true);
    record.set(filename, 46);
    chunks.push(header, bytes);
    index.push(record);
    indexBytes += record.length;
    offset += header.length + bytes.length;
  }
  const end = new ArrayBuffer(22);
  const last = new DataView(end);
  last.setUint32(0, 0x06054b50, true);
  last.setUint16(8, index.length, true);
  last.setUint16(10, index.length, true);
  last.setUint32(12, indexBytes, true);
  last.setUint32(16, offset, true);
  return new Blob([...chunks, ...index, end]);
}

export async function readZip(blob) {
  const bytes = await blob.arrayBuffer();
  const zip = new DataView(bytes);
  const invalid = () => new Error('无法读取这个 .xlsx 文件。请用 Excel 另存为普通工作簿后重试。');
  let end = bytes.byteLength - 22;
  while (end >= Math.max(0, bytes.byteLength - 65557) &&
         (zip.getUint32(end, true) !== 0x06054b50 ||
          end + 22 + zip.getUint16(end + 20, true) !== bytes.byteLength)) end--;
  if (end < Math.max(0, bytes.byteLength - 65557)) throw invalid();
  let at = zip.getUint32(end + 16, true);
  const count = zip.getUint16(end + 10, true);
  if (count > 2048) throw invalid();
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || zip.getUint32(at, true) !== 0x02014b50) throw invalid();
    const method = zip.getUint16(at + 10, true);
    const size = zip.getUint32(at + 20, true);
    const expanded = zip.getUint32(at + 24, true);
    const nameSize = zip.getUint16(at + 28, true);
    const extraSize = zip.getUint16(at + 30, true);
    const commentSize = zip.getUint16(at + 32, true);
    const local = zip.getUint32(at + 42, true);
    if (local + 30 > at || at + 46 + nameSize > end) throw invalid();
    const name = decoder.decode(new Uint8Array(bytes, at + 46, nameSize));
    const start = local + 30 + zip.getUint16(local + 26, true) + zip.getUint16(local + 28, true);
    if (start + size > end) throw invalid();
    entries.set(name, async () => {
      if (expanded > 12000000 || ![0, 8].includes(method)) throw invalid();
      const data = new Uint8Array(bytes, start, size);
      if (!method) return decoder.decode(data);
      const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      const parts = [];
      let total = 0;
      for (;;) {
        const {value, done} = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > expanded) {
          await reader.cancel();
          throw invalid();
        }
        parts.push(value);
      }
      if (total !== expanded) throw invalid();
      return new Blob(parts).text();
    });
    at += 46 + nameSize + extraSize + commentSize;
  }
  return entries;
}

