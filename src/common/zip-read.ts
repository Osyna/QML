import { inflateRawSync } from 'node:zlib';
import { crc32 } from '../core/formats/zip';

export function unzip(data: Uint8Array): Record<string, Uint8Array> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const decoder = new TextDecoder();
  let end = data.length - 22;
  while (end >= Math.max(0, data.length - 65557) && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50) throw new Error('Invalid ZIP directory');
  const count = view.getUint16(end + 10, true);
  let pos = view.getUint32(end + 16, true);
  const files: Record<string, Uint8Array> = Object.create(null);
  for (let i = 0; i < count; i++) {
    if (view.getUint32(pos, true) !== 0x02014b50) throw new Error('Invalid ZIP entry');
    const flags = view.getUint16(pos + 8, true);
    const method = view.getUint16(pos + 10, true);
    const crc = view.getUint32(pos + 16, true);
    const compressed = view.getUint32(pos + 20, true);
    const size = view.getUint32(pos + 24, true);
    const nameLength = view.getUint16(pos + 28, true);
    const extra = view.getUint16(pos + 30, true);
    const comment = view.getUint16(pos + 32, true);
    const name = decoder.decode(data.subarray(pos + 46, pos + 46 + nameLength));
    const local = view.getUint32(pos + 42, true);
    if (flags & 1 || view.getUint32(local, true) !== 0x04034b50)
      throw new Error('Unsupported ZIP entry');
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const bytes = data.subarray(start, start + compressed);
    const value =
      method === 0
        ? bytes.slice()
        : method === 8
          ? new Uint8Array(inflateRawSync(bytes))
          : undefined;
    if (!value || value.length !== size || crc32(value) !== crc)
      throw new Error('Invalid or unsupported ZIP content');
    files[name] = value;
    pos += 46 + nameLength + extra + comment;
  }
  return files;
}
