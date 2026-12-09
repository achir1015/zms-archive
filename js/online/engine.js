/* 線上版／手機版壓縮引擎介面（Z7）：把 7-Zip（WebAssembly，在 worker.js 背景執行）包成好用的函式。
 * 檔案只在這台裝置處理，不會上傳到任何伺服器。 */
(function (global) {
  'use strict';
  const Z7 = {};
  let worker = null;
  let seq = 0;
  const waiting = new Map();
  const NOPW = '-pzc nopw';          // 沒有密碼時也要給 -p，避免 7-Zip 停下來問密碼

  function getWorker() {
    if (worker) return worker;
    worker = new Worker('js/online/worker.js');
    worker.onmessage = (ev) => {
      const m = ev.data;
      const w = waiting.get(m.id);
      if (!w) return;
      waiting.delete(m.id);
      if (m.ok) w.resolve(m); else w.reject(new Error(m.error));
    };
    worker.onerror = (e) => {
      for (const w of waiting.values()) w.reject(new Error('壓縮引擎發生錯誤：' + (e.message || '記憶體可能不夠')));
      waiting.clear();
      worker = null;
    };
    return worker;
  }

  /** 低階：files=[{path,data}]、args、collect */
  Z7.run = function (files, args, collect, dirs, cwd) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      getWorker().postMessage({ id, files, args: [args[0], '-bd'].concat(args.slice(1)), collect, dirs, cwd });
    });
  };

  /** 把 File／Blob 轉成 Uint8Array */
  Z7.bytes = async (f) => (f instanceof Uint8Array ? f : new Uint8Array(await f.arrayBuffer()));

  /** 一個壓縮檔可能是好幾個分卷：src = { name, parts:[File...] }（第一個是主檔） */
  async function srcFiles(src) {
    const out = [];
    for (const f of src.parts) out.push({ path: 'a/' + f.name, data: await Z7.bytes(f) });
    return out;
  }
  const mainPath = (src) => '/a/' + src.parts[0].name;
  const pw = (p) => (p ? '-p' + p : NOPW);
  const cp = (src) => (src.cp ? ['-mcp=' + src.cp] : []);

  function errText(lines) {
    const t = lines.filter((l) => l.startsWith('!') || /ERROR|Error:|Wrong password|Can not open|Cannot open|Data Error|CRC Failed|Unexpected end|Headers Error/i.test(l)).map((l) => l.replace(/^!/, '')).join('\n');
    return t;
  }
  function needsPw(lines) { return /Wrong password|encrypted archive|Can not open encrypted/i.test(lines.join('\n')); }
  const crashed = (lines) => lines.some((l) => /^!\d+$/.test(l));      // 7-Zip WebAssembly 的內部例外（只有一個數字）
  function friendly(lines, code) {
    const t = errText(lines);
    if (needsPw(lines)) return '密碼不對（或需要密碼）';
    if (/Can not open the file as archive|Cannot open the file as archive|is not archive/i.test(t)) return '不是壓縮檔，或格式不支援';
    if (/Unexpected end of archive|Missing volume|There are some data after|Unavailable start/i.test(t)) return '壓縮檔不完整（可能少了分卷或下載不完整）';
    if (/CRC Failed|Data Error|Headers Error/i.test(t)) return '壓縮檔有損壞（可到「工具箱 → 修復取回」救回完整的檔案）';
    if (/memory|Cannot allocate/i.test(t)) return '這台裝置的記憶體不夠處理這麼大的檔案，請改用電腦版';
    return (t.split('\n')[0] || '處理失敗（代碼 ' + code + '）').slice(0, 200);
  }
  Z7.friendly = friendly;

  /** 解析 7z l -slt 的輸出 */
  function parseList(lines) {
    const arc = {};
    const entries = [];
    let i = 0;
    while (i < lines.length && lines[i] !== '--') i++;
    i++;
    for (; i < lines.length && !/^-{5,}$/.test(lines[i]); i++) {
      const m = /^([^=]+?) = (.*)$/.exec(lines[i]);
      if (m) arc[m[1]] = m[2];
    }
    let cur = null;
    for (i++; i < lines.length; i++) {
      const l = lines[i];
      if (!l.trim()) { if (cur && cur.Path != null) entries.push(cur); cur = null; continue; }
      const m = /^([^=]+?) = (.*)$/.exec(l);
      if (!m) continue;
      cur = cur || {};
      cur[m[1]] = m[2];
    }
    if (cur && cur.Path != null) entries.push(cur);
    return {
      type: (arc.Type || '').toLowerCase(),
      headerEncrypted: false,
      volumes: Number(arc.Volumes || 1),
      solid: arc.Solid === '+',
      method: arc.Method || '',
      entries: entries.map((e) => ({
        name: e.Path.replace(/\\/g, '/'),
        dir: e.Folder === '+' || /^D/.test(e.Attributes || ''),
        size: Number(e.Size || 0),
        packed: Number(e['Packed Size'] || 0),
        mtime: e.Modified ? Date.parse(e.Modified.replace(' ', 'T')) || 0 : 0,
        encrypted: e.Encrypted === '+',
        crc: (e.CRC || '').toUpperCase(),
        method: e.Method || '',
      })),
    };
  }

  /** 列出內容：成功 → {type, entries, password}；需要密碼 → 丟出 err.needPassword */
  Z7.list = async function (src, password) {
    const files = await srcFiles(src);
    const r = await Z7.run(files, ['l', '-slt', pw(password), ...cp(src), mainPath(src)]);
    const is7z = files[0].data[0] === 0x37 && files[0].data[1] === 0x7a && files[0].data[2] === 0xbc;
    if (r.code !== 0 && crashed(r.lines) && is7z) { const e = new Error(password ? '密碼不對' : '需要密碼'); e.needPassword = true; e.headerEncrypted = true; throw e; }
    if (r.code !== 0 && crashed(r.lines)) { const e = new Error('壓縮檔有損壞，無法讀取目錄（可用「修復取回」救回完整的檔案）'); e.broken = true; throw e; }
    if (r.code !== 0 && needsPw(r.lines)) { const e = new Error('需要密碼'); e.needPassword = true; e.headerEncrypted = true; throw e; }
    if (r.code !== 0 && !r.lines.some((l) => l.startsWith('Path = '))) throw new Error(friendly(r.lines, r.code));
    const info = parseList(r.lines);
    info.password = password || '';
    info.warn = r.code !== 0 ? friendly(r.lines, r.code) : '';
    return info;
  };

  /** 測試密碼（對內容加密的壓縮檔）：只測最小的一個加密檔，比較快 */
  Z7.checkPassword = async function (src, password, info) {
    const enc = (info && info.entries || []).filter((e) => e.encrypted && !e.dir).sort((a, b) => a.size - b.size)[0];
    const args = ['t', pw(password), ...cp(src), mainPath(src)];
    if (enc) args.push(enc.name, '-r-');
    const r = await Z7.run(await srcFiles(src), args);
    return r.code === 0;
  };

  /** 解開密碼：先試給的密碼，再試清單裡的每一個。回傳 {password, info} 或 null */
  Z7.unlock = async function (src, candidates, onTry) {
    let info = null;
    try { info = await Z7.list(src, ''); } catch (e) { if (!e.needPassword) throw e; }
    if (info && !info.entries.some((x) => x.encrypted)) return { password: '', info };
    for (const p of candidates) {
      if (!p) continue;
      if (onTry) onTry(p);
      if (!info) {
        try { const i2 = await Z7.list(src, p); if (await Z7.checkPassword(src, p, i2)) return { password: p, info: i2 }; } catch (e) { /* 下一個 */ }
      } else if (await Z7.checkPassword(src, p, info)) { info.password = p; return { password: p, info }; }
    }
    return info ? { password: null, info } : null;
  };

  /** 解壓縮：members 省略 = 全部；回傳 {files:[{path,data,dir}], error, partial} */
  Z7.extract = async function (src, password, members, opt = {}) {
    const args = [opt.flat ? 'e' : 'x', pw(password), ...cp(src), '-o/x', '-y', mainPath(src)];
    if (members && members.length) { args.push(...members); args.push('-r-'); }
    const r = await Z7.run(await srcFiles(src), args, 'dir:/x', ['/x']);
    const files = r.files.filter((f) => !f.dir);
    return { files: r.files, error: r.code !== 0 ? friendly(r.lines, r.code) : '', partial: r.code !== 0 && files.length > 0, needPassword: r.code !== 0 && needsPw(r.lines) };
  };

  Z7.test = async function (src, password) {
    const r = await Z7.run(await srcFiles(src), ['t', pw(password), ...cp(src), mainPath(src)]);
    const m = r.lines.join('\n').match(/Files: (\d+)/);
    return { ok: r.code === 0, error: r.code !== 0 ? friendly(r.lines, r.code) : '', files: m ? Number(m[1]) : null, lines: r.lines };
  };

  /** 建立壓縮檔。items=[{path, data | dir:true}]，opt={fmt, level, password, encryptNames, zipCrypto, volume(位元組), name} → [{name, data}] */
  Z7.create = async function (items, opt) {
    const fmt = opt.fmt || 'zip';
    const base = opt.name || 'archive';
    const files = items.map((it) => ({ path: 'in/' + it.path, data: it.data, dir: it.dir }));
    const lvl = ['-mx0', '-mx1', '-mx3', '-mx5', '-mx7', '-mx9'][Math.max(0, Math.min(5, opt.level == null ? 3 : opt.level))];
    const tops = [...new Set(items.map((it) => it.path.split('/')[0]))];
    let args;
    let outName;
    if (/^tar\./.test(fmt) || fmt === 'gz' || fmt === 'xz' || fmt === 'bz2' || fmt === 'zst') {
      const comp = fmt.replace('tar.', '');
      const t = comp === 'gz' ? 'gzip' : comp === 'bz2' ? 'bzip2' : comp;
      if (fmt.startsWith('tar.')) {
        const r1 = await Z7.run(files, ['a', '-ttar', '/w/t.tar', ...tops], 'dir:/w', ['/w'], '/in');
        if (r1.code !== 0) throw new Error(friendly(r1.lines, r1.code));
        const tar = r1.files.find((f) => f.path === 't.tar');
        outName = base + '.' + fmt;
        args = ['a', '-t' + t, lvl, '/o/' + outName, '/w/' + base + '.tar'];
        const r2 = await Z7.run([{ path: 'w/' + base + '.tar', data: tar.data }], vol(args, opt), 'dir:/o', ['/o']);
        if (r2.code !== 0) throw new Error(friendly(r2.lines, r2.code));
        return r2.files.map((f) => ({ name: f.path, data: f.data }));
      }
      outName = items[0].path.split('/').pop() + '.' + comp;
      args = ['a', '-t' + t, lvl, '/o/' + outName, items[0].path];
    } else {
      outName = base + '.' + fmt;
      args = ['a', '-t' + fmt, lvl, '/o/' + outName, ...tops];
      if (opt.password) {
        args.push('-p' + opt.password);
        if (fmt === '7z' && opt.encryptNames) args.push('-mhe=on');
        if (fmt === 'zip') args.push(opt.zipCrypto ? '-mem=ZipCrypto' : '-mem=AES256');
      }
      if (fmt === 'zip') args.push('-mcu=on');           // 中文檔名用 UTF-8，Windows 與 Mac 都看得懂
    }
    const r = await Z7.run(files, vol(args, opt), 'dir:/o', ['/o'], '/in');
    if (r.code !== 0) throw new Error(friendly(r.lines, r.code));
    return r.files.filter((f) => !f.dir).map((f) => ({ name: f.path, data: f.data })).sort((a, b) => (a.name < b.name ? -1 : 1));
  };
  function vol(args, opt) {
    if (opt.volume) args.push('-v' + Math.max(64 * 1024, Math.round(opt.volume)) + 'b');
    return args;
  }

  /** ZIP／7Z 編輯：delete names、rename {old:new}、add items → 新的壓縮檔 bytes */
  Z7.edit = async function (src, password, op) {
    const name = src.parts[0].name;
    const files = await srcFiles(src);
    let args;
    const pp = password ? ['-p' + password] : [];
    if (op.delete) args = ['d', ...pp, mainPath(src), ...op.delete, '-r-'];
    else if (op.rename) { args = ['rn', ...pp, mainPath(src)]; for (const [a, b] of Object.entries(op.rename)) args.push(a, b); }
    else if (op.add) {
      for (const it of op.add) files.push({ path: 'in/' + it.path, data: it.data, dir: it.dir });
      const tops = [...new Set(op.add.map((it) => it.path.split('/')[0]))];
      args = ['a', mainPath(src), ...tops];
      if (password) args.push('-p' + password);
      if (/\.zip$/i.test(name)) args.push('-mcu=on');
    }
    const r = await Z7.run(files, args, 'dir:/a', ['/a', '/in'], '/in');
    if (r.code !== 0) throw new Error(friendly(r.lines, r.code));
    const f = r.files.find((x) => x.path === name);
    return f.data;
  };

  /** 雜湊：algos 例如 ['CRC32','MD5','SHA1','SHA256'] → {演算法: 值} */
  Z7.hash = async function (file, algos) {
    const out = {};
    const data = await Z7.bytes(file);
    for (const a of algos) {
      if (/^SHA(1|256|384|512)$/.test(a) && global.crypto && crypto.subtle) {
        const d = await crypto.subtle.digest('SHA-' + a.slice(3), data);
        out[a] = [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
        continue;
      }
      const r = await Z7.run([{ path: 'h/f', data: data.slice() }], ['h', '-scrc' + a, '/h/f']);
      const line = r.lines.find((l) => /\s+f$/.test(l) && /^[0-9A-Fa-f]{6,}/.test(l.trim()));
      out[a] = line ? line.trim().split(/\s+/)[0].toUpperCase() : '（無法計算）';
    }
    return out;
  };

  /** 分卷：把使用者選的檔案依壓縮檔分組 → [{name, parts:[File]}] */
  Z7.group = function (files) {
    const groups = new Map();
    const order = [];
    const key = (n) => {
      const l = n.toLowerCase();
      let m;
      if ((m = /^(.*)\.part0*(\d+)\.rar$/.exec(l))) return [m[1] + '.rar', Number(m[2])];
      if ((m = /^(.*\.(7z|zip|rar|tar|gz|xz|bz2|wim|iso))\.(\d{3})$/.exec(l))) return [m[1], Number(m[3])];
      if ((m = /^(.*)\.z(\d{2})$/.exec(l))) return [m[1] + '.zip', Number(m[2])];
      if ((m = /^(.*)\.zip$/.exec(l))) return [m[1] + '.zip', 999];        // 分割 ZIP 的 .zip 是最後一卷
      if ((m = /^(.*)\.r(\d{2})$/.exec(l))) return [m[1] + '.rar', Number(m[2]) + 2];
      if ((m = /^(.*)\.rar$/.exec(l))) return [m[1] + '.rar', 1];
      return [l, 0];
    };
    for (const f of files) {
      const [k, n] = key(f.name);
      if (!groups.has(k)) { groups.set(k, []); order.push(k); }
      groups.get(k).push({ f, n });
    }
    return order.map((k) => {
      const arr = groups.get(k).sort((a, b) => a.n - b.n);
      let parts = arr.map((x) => x.f);
      // 分割 ZIP（.z01 … .zip）要開 .zip；其他分卷開第一卷
      const zipMain = parts.find((p) => /\.zip$/i.test(p.name));
      if (zipMain && parts.some((p) => /\.z\d{2}$/i.test(p.name))) parts = [zipMain, ...parts.filter((p) => p !== zipMain)];
      return { name: parts[0].name, parts };
    });
  };

  Z7.ARCHIVE_RE = /\.(zip|zipx|7z|rar|tar|tgz|tbz2?|txz|tzst|gz|bz2|xz|zst|lz|lzma|z|wim|swm|esd|cab|iso|img|vhdx?|arj|lzh|lha|cpio|rpm|deb|dmg|xar|pkg|msi|chm|udf|apfs|squashfs|z\d{2}|r\d{2}|\d{3})$/i;
  Z7.isArchive = (name) => Z7.ARCHIVE_RE.test(name) || /\.part\d+\.rar$/i.test(name);

  // ================================================================ 高階：自動選擇處理方式
  const ZJ = () => global.ZipJS;
  const isZipBytes = (u8) => u8[0] === 0x50 && u8[1] === 0x4b;

  /** 開啟壓縮檔（自動試密碼）→ {info, password, legacy}；需要密碼而清單都不對 → {needPassword:true} */
  Z7.open = async function (src, candidates = [], onTry) {
    const first = await Z7.bytes(src.parts[0]);
    if (src.parts.length === 1 && isZipBytes(first) && (src.encoding && src.encoding !== 'auto' ? true : ZJ().needsLegacy(first))) {
      const info = ZJ().list(first, src.encoding);
      info.password = '';
      if (info.entries.some((e) => e.encrypted)) {
        for (const p of candidates) {
          if (onTry) onTry(p);
          const r = await ZJ().extractAll(first, { encoding: src.encoding, password: p, members: [info.entries.find((e) => e.encrypted && !e.dir).name] });
          if (r.files.length && !r.failed.length) { info.password = p; return { info, password: p, legacy: true }; }
        }
        return { info, needPassword: true, legacy: true };
      }
      return { info, password: '', legacy: true };
    }
    const u = await Z7.unlock(src, candidates, onTry);
    if (!u) return { needPassword: true, headerEncrypted: true };
    if (u.password == null) return { info: u.info, needPassword: true };
    return { info: u.info, password: u.password };
  };

  /** 解壓縮（自動：舊編碼 ZIP、TAR.GZ 兩層、損壞時改用修復）→ {files, error, failed} */
  Z7.smartExtract = async function (src, password, members, opt = {}) {
    const first = await Z7.bytes(src.parts[0]);
    if (opt.legacy || (src.parts.length === 1 && isZipBytes(first) && (src.encoding && src.encoding !== 'auto' || ZJ().needsLegacy(first)))) {
      const r = await ZJ().extractAll(first, { encoding: src.encoding, password, members });
      return { files: r.files, failed: r.failed, error: r.failed.length ? r.failed.length + ' 個檔案沒有解開：' + r.failed[0].error : '' };
    }
    let r;
    try { r = await Z7.extract(src, password, members); } catch (e) { r = { files: [], error: e.message }; }
    const real = r.files.filter((f) => !f.dir);
    // .tar.gz／.tar.xz／.tgz…：第一層只得到一個 .tar → 再解一次
    if (!r.error && real.length === 1 && /\.tar$/i.test(real[0].path) && !(members && members.length)) {
      const inner = { name: real[0].path, parts: [new File([real[0].data], real[0].path.split('/').pop())] };
      const r2 = await Z7.extract(inner, '', null);
      if (!r2.error) return { files: r2.files, error: '', failed: [] };
    }
    if (r.error && !r.needPassword && isZipBytes(first) && src.parts.length === 1 && real.length === 0) {
      const rep = await ZJ().extractAll(first, { mode: 'scan', password, members, encoding: src.encoding });
      if (rep.files.length) return { files: rep.files, failed: rep.failed, error: '壓縮檔有損壞，已救回 ' + rep.files.filter((f) => !f.dir).length + ' 個完整的檔案' + (rep.failed.length ? '，' + rep.failed.length + ' 個壞掉' : ''), repaired: true };
    }
    return { files: r.files, error: r.error, failed: [], needPassword: r.needPassword };
  };

  /** 修復取回：ZIP 用掃描標頭；其他格式盡量解開完整的部分 */
  Z7.repair = async function (src, password) {
    const first = await Z7.bytes(src.parts[0]);
    if (isZipBytes(first) && src.parts.length === 1) {
      const rep = await ZJ().extractAll(first, { mode: 'scan', password, encoding: src.encoding });
      return { files: rep.files, failed: rep.failed };
    }
    let r;
    try { r = await Z7.extract(src, password, null); } catch (e) { r = { files: [], error: e.message }; }
    return { files: r.files, failed: r.error ? [{ name: '（其餘檔案）', error: r.error }] : [] };
  };

  global.Z7 = Z7;
})(window);
