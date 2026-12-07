const encoder = new TextEncoder();
const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n >>> 0;
});
export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}
export function zip(files: Record<string, string | Uint8Array>): Uint8Array {
  const chunks: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  const header = (size: number) => {
    const data = new Uint8Array(size);
    return { data, view: new DataView(data.buffer) };
  };
  for (const [name, value] of Object.entries(files)) {
    const filename = encoder.encode(name);
    const content = typeof value === 'string' ? encoder.encode(value) : value;
    if (filename.length > 65535 || content.length > 0xffffffff)
      throw new Error('ZIP entry too large');
    const crc = crc32(content);
    const local = header(30 + filename.length);
    const v = local.view;
    v.setUint32(0, 0x04034b50, true);
    v.setUint16(4, 20, true);
    v.setUint16(6, 0x800, true);
    v.setUint16(12, 33, true);
    v.setUint32(14, crc, true);
    v.setUint32(18, content.length, true);
    v.setUint32(22, content.length, true);
    v.setUint16(26, filename.length, true);
    local.data.set(filename, 30);
    const central = header(46 + filename.length);
    const c = central.view;
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x800, true);
    c.setUint16(14, 33, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, content.length, true);
    c.setUint32(24, content.length, true);
    c.setUint16(28, filename.length, true);
    c.setUint32(42, offset, true);
    central.data.set(filename, 46);
    chunks.push(local.data, content);
    directory.push(central.data);
    offset += local.data.length + content.length;
  }
  if (directory.length > 65535 || offset > 0xffffffff) throw new Error('ZIP archive too large');
  const size = directory.reduce((sum, item) => sum + item.length, 0);
  const end = header(22);
  end.view.setUint32(0, 0x06054b50, true);
  end.view.setUint16(8, directory.length, true);
  end.view.setUint16(10, directory.length, true);
  end.view.setUint32(12, size, true);
  end.view.setUint32(16, offset, true);
  const result = new Uint8Array(offset + size + 22);
  let pos = 0;
  for (const chunk of [...chunks, ...directory, end.data]) {
    result.set(chunk, pos);
    pos += chunk.length;
  }
  return result;
}
