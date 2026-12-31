// SPDX-License-Identifier: AGPL-3.0-only
// 不壓縮的 ZIP，內容可以是片段或 Blob。總長要小於 4 GB。
const TABLE = Uint32Array.from({length: 256}, (_, n) => { for (let k = 0; k < 8; ++k) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n >>> 0; });
// 分段算時，crc 給上一段的結果。
export function crc32(bytes, crc = 0) {
  let c = ~crc >>> 0;
  for (let i = 0; i < bytes.length; ++i) c = TABLE[(c ^ bytes[i]) & 255] ^ c >>> 8;
  return ~c >>> 0;
}
// files：[{name, parts, size, crc}]
export function zip(files, now = new Date()) {
  const text = new TextEncoder(), parts = [], index = [];
  const time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1, day = Math.max(0, now.getFullYear() - 1980) << 9 | now.getMonth() + 1 << 5 | now.getDate();
  let at = 0;
  for (const f of files) {
    const name = text.encode(f.name);
    // 兩種檔頭共用後半段；0x800 表示檔名是 UTF-8。
    const head = (size, sign, skip) => {
      const b = new Uint8Array(size + name.length), v = new DataView(b.buffer);
      v.setUint32(0, sign, true); if (skip) v.setUint16(4, 20, true);
      const o = 4 + skip;
      v.setUint16(o, 20, true); v.setUint16(o + 2, 0x800, true); v.setUint16(o + 6, time, true); v.setUint16(o + 8, day, true);
      v.setUint32(o + 10, f.crc, true); v.setUint32(o + 14, f.size, true); v.setUint32(o + 18, f.size, true); v.setUint16(o + 22, name.length, true);
      if (skip) v.setUint32(42, at, true);
      b.set(name, size);
      return b;
    };
    const local = head(30, 0x04034b50, 0);
    index.push(head(46, 0x02014b50, 2));
    parts.push(local, ...f.parts);
    at += local.length + f.size;
    if (at > 0xffffffff - 1e6) throw new Error('zip too large');
  }
  const dir = index.reduce((n, b) => n + b.length, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, dir, true); end.setUint32(16, at, true);
  return {parts: [...parts, ...index, new Uint8Array(end.buffer)], size: at + dir + 22};
}
