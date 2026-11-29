/* Retro Source Vault — minimal ZIP (store) writer used for PK3 texture packs, galleries and offline bundles.
 * Stored (uncompressed) entries + CRC-32, ZIP64 not needed (< 4 GB). Works in browsers and Node. */
(function () {
  'use strict';
  const RSV = (globalThis.RSV = globalThis.RSV || {});
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(u8) {
    let c = 0xffffffff;
    for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  const enc = new TextEncoder();
  function toU8(data) {
    if (typeof data === 'string') return enc.encode(data);
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    throw new Error('zip: unsupported entry data');
  }
  function dosTime(d) {
    return {
      time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
      date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
    };
  }

  class ZipWriter {
    constructor() { this.entries = []; this.names = new Set(); }
    add(name, data) {
      name = String(name).replace(/\\/g, '/').replace(/^\/+/, '');
      if (this.names.has(name)) throw new Error(`zip: duplicate entry ${name}`);
      this.names.add(name);
      const u8 = toU8(data);
      this.entries.push({ name, nameU8: enc.encode(name), data: u8, crc: crc32(u8) });
      return this;
    }
    get size() { return this.entries.reduce((s, e) => s + e.data.length + e.nameU8.length * 2 + 76, 22); }
    /** @returns {Uint8Array} */
    build() {
      const { time, date } = dosTime(new Date());
      const total = this.size;
      if (total > 0xfffffff0) throw new Error('zip: archive too large');
      const out = new Uint8Array(total);
      const dv = new DataView(out.buffer);
      let o = 0;
      const offs = [];
      for (const e of this.entries) {
        offs.push(o);
        dv.setUint32(o, 0x04034b50, true); dv.setUint16(o + 4, 20, true); dv.setUint16(o + 6, 0x0800, true); dv.setUint16(o + 8, 0, true);
        dv.setUint16(o + 10, time, true); dv.setUint16(o + 12, date, true); dv.setUint32(o + 14, e.crc, true);
        dv.setUint32(o + 18, e.data.length, true); dv.setUint32(o + 22, e.data.length, true);
        dv.setUint16(o + 26, e.nameU8.length, true); dv.setUint16(o + 28, 0, true);
        out.set(e.nameU8, o + 30); o += 30 + e.nameU8.length;
        out.set(e.data, o); o += e.data.length;
      }
      const cdStart = o;
      this.entries.forEach((e, i) => {
        dv.setUint32(o, 0x02014b50, true); dv.setUint16(o + 4, 20, true); dv.setUint16(o + 6, 20, true); dv.setUint16(o + 8, 0x0800, true);
        dv.setUint16(o + 10, 0, true); dv.setUint16(o + 12, time, true); dv.setUint16(o + 14, date, true); dv.setUint32(o + 16, e.crc, true);
        dv.setUint32(o + 20, e.data.length, true); dv.setUint32(o + 24, e.data.length, true); dv.setUint16(o + 28, e.nameU8.length, true);
        dv.setUint16(o + 30, 0, true); dv.setUint16(o + 32, 0, true); dv.setUint16(o + 34, 0, true); dv.setUint16(o + 36, 0, true);
        dv.setUint32(o + 38, 0, true); dv.setUint32(o + 42, offs[i], true);
        out.set(e.nameU8, o + 46); o += 46 + e.nameU8.length;
      });
      const cdSize = o - cdStart;
      dv.setUint32(o, 0x06054b50, true); dv.setUint16(o + 4, 0, true); dv.setUint16(o + 6, 0, true);
      dv.setUint16(o + 8, this.entries.length, true); dv.setUint16(o + 10, this.entries.length, true);
      dv.setUint32(o + 12, cdSize, true); dv.setUint32(o + 16, cdStart, true); dv.setUint16(o + 20, 0, true);
      return out;
    }
  }

  /** Read a stored/deflated zip's central directory (used by tests to validate exports). */
  function readZip(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('zip: end of central directory not found');
    const n = dv.getUint16(eocd + 10, true);
    let o = dv.getUint32(eocd + 16, true);
    const dec = new TextDecoder();
    const files = [];
    for (let i = 0; i < n; i++) {
      if (dv.getUint32(o, true) !== 0x02014b50) throw new Error('zip: bad central directory');
      const method = dv.getUint16(o + 10, true), crc = dv.getUint32(o + 16, true), size = dv.getUint32(o + 20, true);
      const nl = dv.getUint16(o + 28, true), xl = dv.getUint16(o + 30, true), cl = dv.getUint16(o + 32, true), lo = dv.getUint32(o + 42, true);
      const name = dec.decode(u8.subarray(o + 46, o + 46 + nl));
      const lnl = dv.getUint16(lo + 26, true), lxl = dv.getUint16(lo + 28, true);
      const start = lo + 30 + lnl + lxl;
      const data = u8.subarray(start, start + size);
      files.push({ name, method, crc, size, data, crcOk: method === 0 ? crc32(data) === crc : null });
      o += 46 + nl + xl + cl;
    }
    return files;
  }

  RSV.crc32 = crc32; RSV.ZipWriter = ZipWriter; RSV.readZip = readZip;
  if (typeof module !== 'undefined') module.exports = RSV;
})();
