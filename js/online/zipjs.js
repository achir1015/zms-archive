/* 線上版／手機版的 ZIP 補強（ZipJS）：純 JavaScript，只用瀏覽器內建的解壓縮（DecompressionStream）與文字編碼。
 * 用途：
 *  1. 舊 ZIP 的 Big5／GBK／Shift-JIS 檔名（7-Zip WebAssembly 沒有字碼頁表，會變亂碼）
 *  2. 損壞 ZIP 的「修復取回」：不靠中央目錄，從頭掃描每個檔案標頭，CRC 正確的檔案就救回來
 *  3. 傳統 ZipCrypto 密碼（舊 ZIP 常見） */
(function (global) {
  'use strict';
  const ZipJS = {};

  // ---------------------------------------------------------------- CRC32
  const CRC_T = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  ZipJS.crc32 = function (u8, crc = 0) {
    let c = ~crc >>> 0;
    for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
    return ~c >>> 0;
  };

  const u16 = (b, o) => b[o] | (b[o + 1] << 8);
  const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  function dosTime(t, d) {
    return new Date(1980 + (d >> 9), ((d >> 5) & 15) - 1, d & 31, t >> 11, (t >> 5) & 63, (t & 31) * 2).getTime() || 0;
  }

  /** 檔名解碼：有 UTF-8 旗標 → UTF-8；否則先試嚴格 UTF-8，失敗用指定的舊編碼（預設 big5） */
  ZipJS.decodeName = function (raw, flags, enc) {
    if (flags & 0x800) return new TextDecoder('utf-8').decode(raw);
    if (!enc || enc === 'auto') {
      if (raw.every((x) => x < 0x80)) return new TextDecoder('latin1').decode(raw);
      try { return new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch (e) { enc = 'big5'; }
    }
    try { return new TextDecoder(enc).decode(raw); } catch (e) { return new TextDecoder('latin1').decode(raw); }
  };

  /** ZIP 是否需要舊編碼處理（有非 ASCII 檔名、又沒有 UTF-8 旗標） */
  ZipJS.needsLegacy = function (bytes) {
    try {
      return ZipJS.central(bytes).some((e) => !(e.flags & 0x800) && e.raw.some((x) => x >= 0x80) && !isUtf8(e.raw));
    } catch (e) { return false; }
  };
  function isUtf8(raw) { try { new TextDecoder('utf-8', { fatal: true }).decode(raw); return true; } catch (e) { return false; } }

  /** 讀中央目錄 */
  ZipJS.central = function (b) {
    let eocd = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 5 && b[i + 3] === 6) { eocd = i; break; }
    if (eocd < 0) throw new Error('找不到 ZIP 目錄（檔案不完整）');
    const n = u16(b, eocd + 10);
    let p = u32(b, eocd + 16);
    const out = [];
    for (let k = 0; k < n; k++) {
      if (u32(b, p) !== 0x02014b50) throw new Error('ZIP 目錄損壞');
      const flags = u16(b, p + 8), method = u16(b, p + 10), tm = u16(b, p + 12), dt = u16(b, p + 14);
      const crc = u32(b, p + 16), csize = u32(b, p + 20), usize = u32(b, p + 24);
      const nl = u16(b, p + 28), xl = u16(b, p + 30), cl = u16(b, p + 32), off = u32(b, p + 42);
      const raw = b.slice(p + 46, p + 46 + nl);
      out.push({ raw, flags, method, crc, csize, usize, offset: off, mtime: dosTime(tm, dt), mtimeRaw: tm });
      p += 46 + nl + xl + cl;
    }
    return out;
  };

  /** 修復用：從頭掃描本地檔案標頭（不靠中央目錄） */
  ZipJS.scanLocal = function (b) {
    const out = [];
    let i = 0;
    while (i < b.length - 30) {
      if (!(b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 3 && b[i + 3] === 4)) { i++; continue; }
      const flags = u16(b, i + 6), method = u16(b, i + 8), tm = u16(b, i + 10), dt = u16(b, i + 12);
      let crc = u32(b, i + 14), csize = u32(b, i + 18), usize = u32(b, i + 22);
      const nl = u16(b, i + 26), xl = u16(b, i + 28);
      if (nl === 0 || nl > 1024 || i + 30 + nl > b.length) { i++; continue; }
      const raw = b.slice(i + 30, i + 30 + nl);
      const start = i + 30 + nl + xl;
      if (flags & 8) {                         // 大小寫在資料後面：找下一個標頭
        let j = start;
        while (j < b.length - 4 && !(b[j] === 0x50 && b[j + 1] === 0x4b && (b[j + 2] === 7 || b[j + 2] === 3 || b[j + 2] === 1) && (b[j + 3] === 8 || b[j + 3] === 4 || b[j + 3] === 2))) j++;
        if (b[j + 2] === 7) { crc = u32(b, j + 4); csize = u32(b, j + 8); usize = u32(b, j + 12); }
        else csize = j - start;
      }
      out.push({ raw, flags, method, crc, csize, usize, offset: i, dataStart: start, mtime: dosTime(tm, dt), mtimeRaw: tm });
      i = Math.max(i + 1, start + (csize || 0));
    }
    return out;
  };

  // ---------------------------------------------------------------- ZipCrypto（傳統 ZIP 密碼）
  function zipCryptoDecrypt(data, password, check) {
    const keys = new Uint32Array([0x12345678, 0x23456789, 0x34567890]);
    const crcByte = (c, b) => CRC_T[(c ^ b) & 0xff] ^ (c >>> 8);
    const update = (c) => {
      keys[0] = crcByte(keys[0], c);
      keys[1] = (Math.imul((keys[1] + (keys[0] & 0xff)) >>> 0, 134775813) + 1) >>> 0;
      keys[2] = crcByte(keys[2], keys[1] >>> 24);
    };
    for (const c of new TextEncoder().encode(password)) update(c);
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) {
      const t = (keys[2] | 2) & 0xffff;
      const k = ((t * (t ^ 1)) >>> 8) & 0xff;
      const c = data[i] ^ k;
      out[i] = c;
      update(c);
    }
    if (out[11] !== check) return null;      // 密碼不對
    return out.subarray(12);
  }

  async function inflateRaw(u8) {
    const ds = new DecompressionStream('deflate-raw');
    const blob = new Blob([u8]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(blob).arrayBuffer());
  }

  /** 取出一個檔案 → Uint8Array；錯誤會丟出說明 */
  ZipJS.read = async function (b, e, password) {
    let start = e.dataStart;
    if (start == null) {
      const p = e.offset;
      if (u32(b, p) !== 0x04034b50) throw new Error('檔案標頭損壞');
      start = p + 30 + u16(b, p + 26) + u16(b, p + 28);
    }
    let data = b.subarray(start, start + e.csize);
    if (data.length < e.csize) throw new Error('資料不完整');
    if (e.flags & 1) {
      if (e.method === 99) throw new Error('AES 加密（請改用一般解壓縮）');
      if (!password) { const er = new Error('需要密碼'); er.needPassword = true; throw er; }
      const check = e.flags & 8 ? (e.mtimeRaw >> 8) & 0xff : (e.crc >>> 24);
      const d = zipCryptoDecrypt(data, password, check);
      if (!d) { const er = new Error('密碼不對'); er.needPassword = true; throw er; }
      data = d;
    }
    let out;
    if (e.method === 0) out = data.slice();
    else if (e.method === 8) { try { out = await inflateRaw(data); } catch (er) { throw new Error('資料損壞，無法解壓縮'); } }
    else throw new Error('不支援的壓縮方式（' + e.method + '）');
    if (e.crc && ZipJS.crc32(out) !== e.crc) throw new Error('CRC 錯誤（檔案內容損壞）');
    return out;
  };

  /** 全部解開：mode 'central'（一般）或 'scan'（修復）。回傳 {files:[{path,data}], failed:[{name,error}]} */
  ZipJS.extractAll = async function (bytes, opt = {}) {
    const list = opt.mode === 'scan' ? ZipJS.scanLocal(bytes) : ZipJS.central(bytes);
    const files = [];
    const failed = [];
    const seen = new Set();
    for (const e of list) {
      const name = ZipJS.decodeName(e.raw, e.flags, opt.encoding).replace(/\\/g, '/').replace(/^\/+/, '');
      if (!name || seen.has(name)) continue;
      seen.add(name);
      if (opt.members && !opt.members.some((m) => name === m || name.startsWith(m.replace(/\/?$/, '/')))) continue;
      if (name.endsWith('/')) { files.push({ path: name.replace(/\/$/, ''), dir: true }); continue; }
      try { files.push({ path: name, data: await ZipJS.read(bytes, e, opt.password), mtime: e.mtime }); }
      catch (er) { failed.push({ name, error: er.message, needPassword: !!er.needPassword }); }
    }
    return { files, failed };
  };

  /** 列出內容（舊編碼）→ 和 Z7.list 同樣格式 */
  ZipJS.list = function (bytes, encoding) {
    const ents = ZipJS.central(bytes);
    return {
      type: 'zip', legacy: true, encoding: encoding || 'auto',
      entries: ents.map((e) => {
        const name = ZipJS.decodeName(e.raw, e.flags, encoding).replace(/\\/g, '/');
        return { name: name.replace(/\/$/, ''), dir: name.endsWith('/'), size: e.usize, packed: e.csize, mtime: e.mtime, encrypted: !!(e.flags & 1), crc: e.crc.toString(16).toUpperCase().padStart(8, '0'), method: e.method === 8 ? 'Deflate' : e.method === 0 ? 'Store' : String(e.method) };
      }),
    };
  };

  global.ZipJS = ZipJS;
})(window);
