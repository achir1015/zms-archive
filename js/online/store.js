/* 線上版／手機版的共用工具（OL）：選檔、存檔、密碼庫、內建病毒規則、統計。
 * 線上版沒有資料庫：密碼庫、紀錄與設定都存在這台裝置的瀏覽器（localStorage），只有一位使用者。 */
(function (global) {
  'use strict';
  const P = global.Platform;
  if (P.desktop) return;
  const { h } = global.UI;
  const OL = {};

  const LS = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem('zc.' + k)); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('zc.' + k, JSON.stringify(v)); } catch (e) { global.UI.toast('這台裝置的儲存空間已滿，紀錄沒有存起來', 'err'); } },
  };
  OL.LS = LS;

  // ---------------------------------------------------------------- 選檔
  /** accept：'archive'、'image'、'any'、'.zcpw'；dir：選整個資料夾（電腦瀏覽器） */
  OL.pick = function (accept = 'any', multiple = true, dir = false) {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.multiple = multiple;
      if (dir) { inp.webkitdirectory = true; inp.directory = true; }
      if (accept === 'image') inp.accept = 'image/*';
      else if (accept.startsWith('.')) inp.accept = accept;
      inp.style.display = 'none';
      let done = false;
      inp.onchange = () => { done = true; resolve([...inp.files]); inp.remove(); };
      // 有些瀏覽器取消時不會觸發 change：回到頁面後一段時間沒選就當作取消
      global.addEventListener('focus', () => setTimeout(() => { if (!done) { resolve([]); inp.remove(); } }, 1500), { once: true });
      document.body.append(inp);
      inp.click();
    });
  };
  /** File 清單 → 壓縮用的項目 [{path, file}]（資料夾選取時保留相對路徑） */
  OL.items = (files) => files.map((f) => ({ path: (f.webkitRelativePath || f.relPath || f.name).replace(/\\/g, '/'), file: f }));

  /** 拖放進來的資料夾：展開成檔案（含相對路徑） */
  OL.fromDrop = async function (dt) {
    const out = [];
    const entries = [...(dt.items || [])].map((it) => (it.webkitGetAsEntry ? it.webkitGetAsEntry() : null)).filter(Boolean);
    if (!entries.length) return [...dt.files];
    const walk = (en, base) => new Promise((res) => {
      if (en.isFile) en.file((f) => { f.relPath = base + f.name; out.push(f); res(); }, () => res());
      else if (en.isDirectory) {
        const rd = en.createReader();
        const all = [];
        const read = () => rd.readEntries(async (es) => {
          if (!es.length) { for (const e of all) await walk(e, base + en.name + '/'); res(); } else { all.push(...es); read(); }
        }, () => res());
        read();
      } else res();
    });
    for (const en of entries) await walk(en, '');
    return out;
  };

  // ---------------------------------------------------------------- 存檔
  const blobOf = (f) => new Blob([f.data], { type: 'application/octet-stream' });
  /** files=[{path, data}]；只有一個檔案直接存；多個檔案：電腦瀏覽器可存到資料夾，否則打包成 ZIP */
  OL.deliver = async function (files, baseName) {
    files = files.filter((f) => f.data);
    if (!files.length) { global.UI.toast('沒有可以儲存的檔案', 'err'); return null; }
    if (files.length === 1) {
      const name = files[0].path.split('/').pop();
      const where = await P.saveBlob(blobOf(files[0]), name);
      global.UI.toast('已儲存：' + where, 'ok');
      return where;
    }
    const canDir = !!global.showDirectoryPicker && !P.mobileApp;
    let how = 'zip';
    if (canDir) {
      how = await new Promise((res) => {
        global.UI.dialog({ title: '💾 儲存 ' + files.length + ' 個檔案', width: '460px',
          body: h('p', {}, '要存到電腦的資料夾（保留資料夾結構），還是打包成一個 ZIP 下載？'),
          buttons: [{ text: '取消', onclick: () => res(null) }, { text: '打包成 ZIP 下載', onclick: () => res('zip') }, { text: '📁 存到資料夾', cls: 'primary', onclick: () => res('dir') }], onClose: () => res(null) });
      });
      if (!how) return null;
    }
    if (how === 'dir') {
      try {
        const root = await global.showDirectoryPicker({ mode: 'readwrite' });
        let n = 0;
        for (const f of files) {
          const parts = f.path.split('/').filter(Boolean);
          let d = root;
          for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
          const fh = await d.getFileHandle(parts[parts.length - 1], { create: true });
          const w = await fh.createWritable();
          await w.write(f.data); await w.close();
          n++;
        }
        global.UI.toast('已存入資料夾「' + root.name + '」，共 ' + n + ' 個檔案', 'ok');
        return root.name;
      } catch (e) {
        if (e && e.name === 'AbortError') return null;
        global.UI.toast('存到資料夾失敗（' + e.message + '），改用 ZIP 下載', 'err');
      }
    }
    const zip = await global.Z7.create(files.map((f) => ({ path: f.path, data: f.data })), { fmt: 'zip', level: 1, name: baseName || '解壓縮結果' });
    const where = await P.saveBlob(new Blob([zip[0].data]), zip[0].name);
    global.UI.toast('已儲存：' + where, 'ok');
    return where;
  };
  /** 一個或多個壓縮檔輸出（分卷）逐一存檔 */
  OL.saveArchives = async function (outs) {
    const names = [];
    for (const o of outs) names.push(await P.saveBlob(new Blob([o.data]), o.name));
    global.UI.toast('已儲存：' + names.join('、'), 'ok');
    return names;
  };

  // ---------------------------------------------------------------- 密碼庫（這台裝置）
  OL.vault = {
    list: () => LS.get('vault', []),
    save(list) { LS.set('vault', list); },
    add(password, note, category) {
      if (!password) return;
      const list = OL.vault.list();
      const old = list.find((x) => x.password === password);
      if (old) { old.uses = (old.uses || 0) + 1; old.last = Date.now(); if (note && !old.note) old.note = note; }
      else list.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), password, note: note || '', category: category || '自動收錄', fav: false, uses: 1, last: Date.now(), created: Date.now() });
      OL.vault.save(list);
    },
    used(password) { const list = OL.vault.list(); const x = list.find((v) => v.password === password); if (x) { x.uses = (x.uses || 0) + 1; x.last = Date.now(); OL.vault.save(list); } },
    /** 自動試密碼的順序：最愛 → 最常用 → 最近 */
    candidates() {
      return OL.vault.list().slice().sort((a, b) => (b.fav - a.fav) || ((b.uses || 0) - (a.uses || 0)) || ((b.last || 0) - (a.last || 0))).map((x) => x.password);
    },
  };
  if (!LS.get('vaultSeeded', false)) {        // 第一次使用：放幾個常見密碼（可刪）
    const list = OL.vault.list();
    for (const p of ['123456', '1234', '0000', 'password']) if (!list.some((x) => x.password === p)) list.push({ id: 'c' + p, password: p, note: '常見密碼', category: '常見密碼', fav: false, uses: 0, last: 0, created: Date.now() });
    OL.vault.save(list); LS.set('vaultSeeded', true);
  }

  /** 問密碼（自動試都不對時） */
  OL.askPassword = function (name, msg) {
    return new Promise((resolve) => {
      const inp = h('input', { type: 'password', placeholder: '密碼', autocomplete: 'off' });
      const show = h('input', { type: 'checkbox', onchange: () => { inp.type = show.checked ? 'text' : 'password'; } });
      const keep = h('input', { type: 'checkbox', checked: true });
      const close = global.UI.dialog({ title: '🔑 需要密碼', width: '440px',
        body: h('div', { class: 'form' }, h('p', {}, '「' + name + '」' + (msg || '有密碼保護，密碼庫裡的密碼都不對。')), inp,
          h('label', { class: 'small' }, show, ' 顯示密碼'), h('label', { class: 'small' }, keep, ' 密碼正確時存進密碼庫')),
        buttons: [{ text: '略過這個', onclick: () => resolve(null) }, { text: '確定', cls: 'primary', onclick: () => resolve({ password: inp.value, keep: keep.checked }) }], onClose: () => resolve(null) });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { resolve({ password: inp.value, keep: keep.checked }); close(); } });
      setTimeout(() => inp.focus(), 50);
    });
  };

  // ---------------------------------------------------------------- 內建病毒規則（和電腦版的「內建規則」相同）
  const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
  const EXEC = new Set('.exe .scr .com .pif .bat .cmd .vbs .vbe .js .jse .wsf .wsh .hta .msi .ps1 .lnk .jar .cpl .reg .dll'.split(' '));
  const DOCS = new Set('.pdf .doc .docx .xls .xlsx .ppt .pptx .txt .jpg .jpeg .png .gif .mp3 .mp4 .avi .zip .rar .rtf .csv'.split(' '));
  const MACRO = new Set(['.docm', '.xlsm', '.pptm', '.dotm', '.xltm']);
  OL.nameRisks = function (path) {
    const base = path.split('/').pop();
    const low = base.toLowerCase();
    const out = [];
    if (/[‮‭]/.test(base)) out.push('檔名含反轉字元（常用來把 exe 偽裝成文件）');
    const parts = low.split('.');
    if (parts.length >= 3 && EXEC.has('.' + parts[parts.length - 1]) && DOCS.has('.' + parts[parts.length - 2])) out.push('偽裝副檔名（看起來像 .' + parts[parts.length - 2] + '，其實是 .' + parts[parts.length - 1] + ' 程式）');
    else if (/\s{5,}\.\w+$/.test(base)) out.push('檔名用很多空白隱藏真正的副檔名');
    if (low === 'autorun.inf') out.push('自動執行設定檔（隨身碟病毒常見）');
    const ext = low.includes('.') ? low.slice(low.lastIndexOf('.')) : '';
    if (MACRO.has(ext)) out.push('含巨集的 Office 檔（開啟前請確認來源）');
    return out;
  };
  /** files=[{path, data}] → {status, threats:[{file,name}], warnings:[...]} */
  OL.scan = function (files) {
    const threats = [];
    const warnings = [];
    const sig = new TextEncoder().encode(EICAR);
    for (const f of files) {
      if (!f.data) continue;
      for (const w of OL.nameRisks(f.path)) warnings.push({ file: f.path, name: w });
      const d = f.data;
      const lim = Math.min(d.length, 4 * 1024 * 1024);
      let hit = false;
      outer: for (let i = 0; i + sig.length <= lim; i++) {
        if (d[i] !== 0x58) continue;
        for (let k = 1; k < sig.length; k++) if (d[i + k] !== sig[k]) continue outer;
        hit = true; break;
      }
      if (hit) threats.push({ file: f.path, name: 'EICAR-Test-File（防毒測試檔，不是真的病毒）' });
      const ext = f.path.toLowerCase().slice(f.path.lastIndexOf('.'));
      if (d[0] === 0x4d && d[1] === 0x5a && DOCS.has(ext)) warnings.push({ file: f.path, name: '副檔名是文件或圖片，內容卻是 Windows 程式' });
    }
    const status = threats.length ? 'infected' : warnings.length ? 'suspicious' : 'clean';
    const r = { status, threats, warnings, files: files.length, time: Date.now() };
    return r;
  };
  OL.scanLog = function (phase, target, r) {
    const log = LS.get('scanlog', []);
    log.unshift({ phase, target, status: r.status, threats: r.threats.length, warnings: r.warnings.length, detail: r.threats.concat(r.warnings).slice(0, 20), time: Date.now() });
    LS.set('scanlog', log.slice(0, 300));
    if (r.threats.length) OL.stat('threats', r.threats.length);
  };
  /** 掃描結果有威脅：詢問是否刪除（從結果中移除）。回傳處理後的 files */
  OL.confirmThreats = async function (files, r, what) {
    if (!r.threats.length && !r.warnings.length) return files;
    const bad = new Set(r.threats.map((t) => t.file));
    const sus = new Set(r.warnings.map((t) => t.file));
    const list = h('ul', { class: 'small' }, r.threats.map((t) => h('li', { class: 'bad' }, '⛔ ' + t.file + '：' + t.name)), r.warnings.map((t) => h('li', {}, '⚠️ ' + t.file + '：' + t.name)));
    const ans = await new Promise((res) => global.UI.dialog({ title: r.threats.length ? '⛔ 發現病毒或木馬' : '⚠️ 發現可疑的檔案', width: '560px',
      body: h('div', {}, h('p', {}, what + (r.threats.length ? '發現 ' + r.threats.length + ' 個威脅' : '') + (r.warnings.length ? (r.threats.length ? '、' : '發現 ') + r.warnings.length + ' 個可疑檔案' : '') + '。要刪除這些檔案嗎？'), list),
      buttons: [{ text: '保留全部', onclick: () => res('keep') }, r.threats.length ? { text: '只刪除威脅', onclick: () => res('threats') } : null, { text: '刪除威脅與可疑檔', cls: 'danger', onclick: () => res('all') }].filter(Boolean), onClose: () => res('keep') }));
    if (ans === 'keep') return files;
    return files.filter((f) => !(bad.has(f.path) || (ans === 'all' && sus.has(f.path))));
  };

  // ---------------------------------------------------------------- 統計
  OL.stat = function (k, n = 1) {
    const s = LS.get('stats', {});
    const today = new Date().toDateString();
    if (s.day !== today) { s.day = today; s.jobs_today = 0; }
    s[k] = (s[k] || 0) + n;
    LS.set('stats', s);
  };
  OL.stats = () => { const s = LS.get('stats', {}); if (s.day !== new Date().toDateString()) s.jobs_today = 0; s.passwords = OL.vault.list().length; return s; };

  /** 進度遮罩 */
  OL.busy = function (text) {
    const msg = h('div', { class: 'busy-msg' }, text);
    const el = h('div', { class: 'busy-back' }, h('div', { class: 'busy-box' }, h('div', { class: 'spin' }), msg));
    document.body.append(el);
    return { set: (t) => { msg.textContent = t; }, close: () => el.remove() };
  };

  OL.ONLINE_FORMATS = [
    { name: 'ZIP', ext: '.zip .zipx', create: true, encrypt: true, desc: 'AES-256 或傳統 ZipCrypto 加密、分卷；Big5／GBK 舊檔名自動修正' },
    { name: '7Z', ext: '.7z', create: true, encrypt: true, desc: 'AES-256，可連檔名一起加密、分卷' },
    { name: 'TAR 系列', ext: '.tar .tar.gz .tgz .tar.xz .tar.bz2 .tar.zst', create: true, encrypt: false, desc: '兩層自動一次解開' },
    { name: 'GZ／XZ／BZ2／ZST', ext: '.gz .xz .bz2 .zst', create: true, encrypt: false, desc: '單一檔案壓縮' },
    { name: 'RAR', ext: '.rar .part1.rar .r00', create: false, encrypt: true, desc: 'RAR4、RAR5（含密碼、分卷）' },
    { name: 'ISO／WIM／CAB', ext: '.iso .wim .cab .img', create: false, encrypt: false, desc: '光碟映像、Windows 映像、安裝包' },
    { name: '其他', ext: '.arj .lzh .cpio .rpm .deb .dmg .xar .chm', create: false, encrypt: false, desc: '舊格式與安裝包' },
  ];

  global.OL = OL;
})(window);
