/* 線上版／手機版的畫面：和電腦版同樣的分頁，壓縮引擎改用 7-Zip WebAssembly（Z7），檔案只在這台裝置處理。
 * 電腦版才有的功能（工作流程監看資料夾、Defender、右鍵選單、多使用者）會說明並提供下載。 */
(function (global) {
  'use strict';
  const P = global.Platform;
  if (P.desktop) return;
  const { h } = global.UI;
  const UI = global.UI;
  const OL = global.OL;
  const Z7 = global.Z7;
  const App = global.App;
  const F = global.F;
  const DL = 'https://github.com/achir1015/zms-archive/releases/latest';

  App.engines = { formats: OL.ONLINE_FORMATS, online: true };
  const card = (title, ...kids) => h('div', { class: 'card' }, title ? h('h2', {}, title) : null, ...kids);
  const desktopOnly = (what) => h('div', { class: 'card note' }, h('p', {}, '💻 ' + what + '需要電腦版（Windows／Mac）。'), h('button', { onclick: () => P.openUrl(DL) }, '⬇ 下載電腦版'));
  const privacy = () => h('p', { class: 'hint small' }, '🔒 檔案只在這台' + (P.mobileApp ? '手機／平板' : '電腦的瀏覽器') + '裡處理，不會上傳到任何伺服器。');
  const errMsg = (e) => (e && e.message ? e.message : String(e));

  /** 全視窗拖放：壓縮檔 → 任務中心，其他 → 壓縮 */
  let dragBound = false;
  function bindDrop() {
    if (dragBound) return;
    dragBound = true;
    global.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('dragging'); });
    global.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dragging'); });
    global.addEventListener('drop', async (e) => {
      e.preventDefault();
      document.body.classList.remove('dragging');
      const files = await OL.fromDrop(e.dataTransfer);
      if (!files.length) return;
      if (App.cur && App.cur.onFiles && App.cur.onFiles(files) !== false) return;
      routeFiles(files);
    });
  }
  function routeFiles(files) {
    const arcs = files.filter((f) => Z7.isArchive(f.name));
    if (arcs.length === files.length) App.go('tasks', { files });
    else App.go('compress', { files });
  }

  // ====================================================================== 首頁
  App.register('home', {
    render(main) {
      bindDrop();
      const st = OL.stats();
      const drop = h('div', { class: 'drop', id: 'homeDrop' },
        h('div', { class: 'big-ic' }, '🗜️'),
        h('h2', {}, P.mobileApp ? '選擇壓縮檔或檔案' : '把檔案或壓縮檔拖到這裡'),
        h('p', { class: 'hint' }, '壓縮檔 → 「任務中心」解壓縮（會自動試密碼庫、檢查病毒規則）；一般檔案 → 「壓縮」。'),
        h('div', { class: 'row-flex', style: { justifyContent: 'center', marginTop: '8px' } },
          h('button', { class: 'primary big', id: 'btnPickArc', onclick: async () => { const f = await OL.pick('any', true); if (f.length) App.go('tasks', { files: f }); } }, '📤 選擇壓縮檔解壓縮'),
          h('button', { class: 'big', onclick: async () => { const f = await OL.pick('any', true); if (f.length) App.go('compress', { files: f }); } }, '🗜️ 選擇檔案壓縮'),
          h('button', { class: 'big', onclick: async () => { const f = await OL.pick('any', true); if (f.length) App.go('browse', { files: f }); } }, '📂 開啟壓縮包瀏覽')),
        privacy());
      const q = (ic, t, d, fn) => h('button', { class: 'qbtn', onclick: fn }, h('span', { class: 'ic' }, ic), h('div', {}, h('b', {}, t), h('small', {}, d)));
      const ok = (b, t) => h('span', {}, h('i', { class: 'dot ' + (b ? 'ok' : 'warn') }), t);
      const kp = (n, t) => h('div', { class: 'kpi' }, h('b', {}, n), h('small', {}, t));
      main.append(
        h('div', { class: 'grid2' },
          h('div', {}, drop),
          h('div', { class: 'card' }, h('h2', {}, '👋 歡迎使用' + (P.mobileApp ? '手機版' : '線上版')),
            h('div', { class: 'kpis' }, kp(st.jobs_today || 0, '今天的任務'), kp(st.passwords || 0, '密碼庫密碼'), kp(st.threats || 0, '擋下的威脅'), kp(F.size(st.saved || 0), '特殊壓縮省下')),
            h('h3', {}, '引擎狀態'),
            h('div', { class: 'eng' },
              ok(true, '7-Zip 引擎（WebAssembly：ZIP／7Z／RAR／TAR／ISO…）'),
              ok(true, '舊編碼 ZIP 與損壞 ZIP 修復'),
              ok(true, '內建病毒規則（EICAR、偽裝副檔名、巨集…）'),
              ok(false, 'Defender／KicomAV、工作流程、右鍵選單：電腦版')))),
        h('div', { class: 'card' }, h('h2', {}, '常用功能'), h('div', { class: 'quick-grid' },
          q('🔑', '密碼庫', '常用密碼、自動收錄成功的密碼，加密包自動試', () => App.go('vault')),
          q('🛡️', '防毒中心', '內建規則檢查檔案與壓縮檔內容', () => App.go('antivirus')),
          q('🎞️', '特殊壓縮', '批次縮小照片，失敗可單獨重試', () => App.go('special')),
          q('🛠️', '修復取回', '損壞的壓縮檔，救回完整的檔案', () => App.go('toolbox', { tool: 'repair' })),
          q('🔍', '跨包搜尋', '在很多壓縮檔裡找檔案', () => App.go('toolbox', { tool: 'search' })),
          q('⚖️', '資料對比', '兩個壓縮檔哪裡不一樣', () => App.go('toolbox', { tool: 'compare' })),
          q('#️⃣', '檔案校驗', 'CRC32、MD5、SHA-256，產生與驗證校驗清單', () => App.go('toolbox', { tool: 'hash' })),
          q('💻', '下載電腦版', 'Windows／Mac：工作流程、Defender、右鍵選單、多人權限', () => P.openUrl(DL)))));
    },
    onFiles(files) { routeFiles(files); },
  });

  // ====================================================================== 任務中心（批次解壓縮）
  const PURPOSES = [['extract', '解壓縮'], ['test', '測試完整性'], ['repair', '修復取回'], ['convert7z', '轉成 7Z'], ['convertzip', '轉成 ZIP'], ['scan', '只檢查病毒規則']];
  const ENCODINGS = [['auto', '自動'], ['big5', '繁體 Big5'], ['gbk', '簡體 GBK'], ['shift_jis', '日文 Shift-JIS'], ['euc-kr', '韓文 EUC-KR'], ['utf-8', 'UTF-8']];
  const T = { rows: [], filter: 'all' };
  let rowSeq = 0;
  App.register('tasks', {
    render(main, arg) {
      bindDrop();
      if (arg && arg.files) this.add(arg.files);
      this.main = main;
      this.draw();
    },
    onFiles(files) { this.add(files); this.draw(); },
    add(files) {
      for (const g of Z7.group(files)) {
        if (T.rows.some((r) => r.src.parts[0] === g.parts[0])) continue;
        T.rows.push({ id: ++rowSeq, src: g, purpose: 'extract', password: '', encoding: 'auto', status: 'wait', msg: '', sel: true, out: null, open: false });
      }
    },
    draw() {
      const main = this.main;
      main.innerHTML = '';
      const rows = T.rows;
      const sel = rows.filter((r) => r.sel);
      const purpose = h('select', {}, PURPOSES.map(([k, t]) => h('option', { value: k }, t)));
      const pw = h('input', { type: 'password', placeholder: '密碼（留空 = 自動試密碼庫）', autocomplete: 'off' });
      const list = h('table', { class: 'pend' },
        h('tr', {}, h('th', {}, h('input', { type: 'checkbox', checked: rows.length > 0 && sel.length === rows.length, onchange: (e) => { rows.forEach((r) => { r.sel = e.target.checked; }); this.draw(); } })), h('th', {}, '壓縮檔'), h('th', {}, '大小'), h('th', {}, '用途'), h('th', {}, '狀態'), h('th', {}, '')),
        rows.filter((r) => T.filter === 'all' || (T.filter === 'fail' ? r.status === 'fail' : T.filter === 'done' ? r.status === 'done' : r.status === 'wait')).map((r) => this.rowEl(r)));
      main.append(
        card('📋 待處理的壓縮檔',
          h('div', { class: 'row-flex' },
            h('button', { class: 'primary', onclick: async () => { const f = await OL.pick('any', true); if (f.length) { this.add(f); this.draw(); } } }, '➕ 加入壓縮檔'),
            !P.mobileApp ? h('button', { onclick: async () => { const f = await OL.pick('any', true, true); const a = f.filter((x) => Z7.isArchive(x.name)); if (a.length) { this.add(a); this.draw(); } else if (f.length) UI.toast('這個資料夾裡沒有壓縮檔', 'err'); } }, '📁 加入資料夾裡的壓縮檔') : null,
            h('span', { class: 'grow' }),
            ['all', '全部', 'wait', '待處理', 'done', '完成', 'fail', '失敗'].reduce((a, v, i, arr) => (i % 2 ? a : a.concat(h('button', { class: 'chip' + (T.filter === v ? ' on' : ''), onclick: () => { T.filter = v; this.draw(); } }, arr[i + 1]))), []),
            h('button', { onclick: () => { T.rows = rows.filter((r) => r.status !== 'done'); this.draw(); } }, '🧹 清除已完成')),
          rows.length ? null : h('p', { class: 'hint' }, P.mobileApp ? '按「加入壓縮檔」選擇檔案。分卷（.001、.part1.rar、.z01）請一起選，會自動合併。' : '把壓縮檔拖進這個視窗，或按「加入壓縮檔」。一次可以加入很多個；分卷（.001、.part1.rar、.z01）請全部一起選，會自動合併。'),
          rows.length ? h('div', { class: 'cfg-panel' }, h('b', {}, '修改所選配置（' + sel.length + ' 項）'), h('div', { class: 'row-flex' }, purpose, pw,
            h('button', { onclick: () => { sel.forEach((r) => { r.purpose = purpose.value; if (pw.value) r.password = pw.value; r.status = r.status === 'running' ? r.status : 'wait'; }); this.draw(); } }, '套用到 ' + sel.length + ' 項'))) : null,
          rows.length ? h('div', { class: 'tbl-wrap' }, list) : null,
          rows.length ? h('div', { class: 'row-flex', style: { marginTop: '10px' } },
            h('button', { class: 'primary big', id: 'btnStart', disabled: this.running || !sel.some((r) => r.status !== 'done'), onclick: () => this.start() }, this.running ? '處理中…' : '▶ 開始處理所選的 ' + sel.filter((r) => r.status !== 'done').length + ' 項'),
            rows.some((r) => r.out && r.out.length) ? h('button', { onclick: () => this.saveAll() }, '💾 全部結果打包下載') : null) : null,
          privacy()));
    },
    rowEl(r) {
      const st = { wait: ['待處理', ''], running: ['處理中', 'run'], done: ['完成', 'ok'], fail: ['失敗', 'bad'], skip: ['略過', ''] }[r.status];
      const tr = h('tr', { class: r.status === 'fail' ? 'bad' : r.status === 'done' ? 'ok' : '' },
        h('td', {}, h('input', { type: 'checkbox', checked: r.sel, onchange: (e) => { r.sel = e.target.checked; this.draw(); } })),
        h('td', {}, h('b', {}, r.src.name), r.src.parts.length > 1 ? h('span', { class: 'pill' }, r.src.parts.length + ' 個分卷') : null, r.msg ? h('div', { class: 'small ' + (r.status === 'fail' ? 'err-msg' : 'muted') }, r.msg) : null),
        h('td', { class: 'small' }, F.size(r.src.parts.reduce((a, f) => a + f.size, 0))),
        h('td', {}, h('select', { onchange: (e) => { r.purpose = e.target.value; r.status = 'wait'; } }, PURPOSES.map(([k, t]) => h('option', { value: k, selected: r.purpose === k }, t)))),
        h('td', {}, h('span', { class: 'pill ' + st[1] }, st[0])),
        h('td', { class: 'acts' },
          r.out && r.out.length ? h('button', { class: 'primary', onclick: () => this.save(r) }, '💾 儲存') : null,
          h('button', { onclick: () => { r.open = !r.open; this.draw(); } }, r.open ? '收合' : '展開'),
          h('button', { title: '移除', onclick: () => { T.rows = T.rows.filter((x) => x !== r); this.draw(); } }, '✕')));
      if (!r.open) return tr;
      const pw = h('input', { type: 'password', value: r.password, placeholder: '密碼（留空 = 自動試密碼庫）', onchange: (e) => { r.password = e.target.value; } });
      const enc = h('select', { onchange: (e) => { r.encoding = e.target.value; r.src.encoding = e.target.value; } }, ENCODINGS.map(([k, t]) => h('option', { value: k, selected: r.encoding === k }, t)));
      const info = h('div', { class: 'small' });
      const ed = h('tr', { class: 'expand' }, h('td', { colspan: 6 }, h('div', { class: 'row-flex' },
        h('label', {}, '密碼 ', pw), h('label', {}, 'ZIP 舊檔名編碼 ', enc),
        h('button', { onclick: async () => {
          info.textContent = '讀取中…';
          try {
            const o = await Z7.open(r.src, [r.password].concat(OL.vault.candidates()).filter(Boolean));
            if (o.needPassword) { info.textContent = '🔒 有密碼保護，密碼庫裡的密碼都不對，請在左邊輸入密碼'; return; }
            const files = o.info.entries.filter((e) => !e.dir);
            info.innerHTML = '';
            info.append(h('div', {}, (o.info.type || '').toUpperCase() + '：' + files.length + ' 個檔案，解開約 ' + F.size(files.reduce((a, e) => a + e.size, 0)) + (o.password ? '，密碼「' + '•'.repeat(o.password.length) + '」正確' : '')),
              h('div', { class: 'muted' }, files.slice(0, 8).map((e) => e.name).join('、') + (files.length > 8 ? '…' : '')));
            const risks = files.flatMap((e) => OL.nameRisks(e.name).map((w) => e.name + '：' + w));
            if (risks.length) info.append(h('div', { class: 'err-msg' }, '⚠️ ' + risks.slice(0, 3).join('；')));
          } catch (e) { info.textContent = '❌ ' + errMsg(e); }
        } }, '🔍 檢查內容與密碼'),
        h('button', { class: 'primary', onclick: async () => { r.sel = true; T.rows.forEach((x) => { if (x !== r) x.selTmp = x.sel; x.sel = x === r; }); await this.start(); T.rows.forEach((x) => { if (x !== r && x.selTmp != null) { x.sel = x.selTmp; delete x.selTmp; } }); this.draw(); } }, '▶ 只執行這一項')), info));
      return [tr, ed];
    },
    async start() {
      if (this.running) return;
      this.running = true;
      const todo = T.rows.filter((r) => r.sel && r.status !== 'done');
      todo.forEach((r) => { r.status = 'wait'; r.msg = ''; });
      this.draw();
      for (const r of todo) {
        r.status = 'running'; r.msg = '準備中…'; this.draw();
        try { await this.runOne(r); } catch (e) { r.status = 'fail'; r.msg = errMsg(e); }
        OL.stat('jobs_today');
        this.draw();
      }
      this.running = false;
      this.draw();
      const ok = todo.filter((r) => r.status === 'done').length;
      UI.toast('完成 ' + ok + ' 項' + (todo.length - ok ? '，' + (todo.length - ok) + ' 項沒有完成' : ''), ok === todo.length ? 'ok' : 'err');
      const outs = todo.filter((r) => r.out && r.out.length);
      if (outs.length === 1) this.save(outs[0]);
    },
    setMsg(r, t) { r.msg = t; this.draw(); },
    async runOne(r) {
      r.src.encoding = r.encoding;
      const stem = r.src.name.replace(/(\.part\d+)?\.(tar\.\w+|\w+)(\.\d{3})?$/i, '');
      if (r.purpose === 'repair') {
        this.setMsg(r, '掃描並救回完整的檔案…');
        const rep = await Z7.repair(r.src, r.password);
        const got = rep.files.filter((f) => !f.dir);
        r.out = got.map((f) => ({ path: stem + '_取回/' + f.path, data: f.data }));
        r.status = got.length ? 'done' : 'fail';
        r.msg = '救回 ' + got.length + ' 個檔案' + (rep.failed.length ? '，' + rep.failed.length + ' 個壞掉：' + rep.failed.slice(0, 3).map((x) => x.name).join('、') : '');
        return;
      }
      this.setMsg(r, '讀取內容、試密碼…');
      const cands = [r.password].concat(OL.vault.candidates()).filter(Boolean);
      let o;
      try { o = await Z7.open(r.src, cands, () => this.setMsg(r, '試密碼庫的密碼…')); } catch (e) {
        if (/損壞/.test(errMsg(e)) && r.purpose === 'extract') { r.purpose = 'repair'; this.setMsg(r, '壓縮檔有損壞，改用修復取回…'); return this.runOne(r); }
        throw e;
      }
      while (o.needPassword) {
        const ans = await OL.askPassword(r.src.name);
        if (!ans) { r.status = 'skip'; r.msg = '沒有輸入密碼，略過'; return; }
        o = await Z7.open(r.src, [ans.password]);
        if (!o.needPassword) { r.password = ans.password; if (ans.keep) OL.vault.add(ans.password, r.src.name); }
        else UI.toast('密碼不對，請再試一次', 'err');
      }
      const pw = o.password || '';
      if (pw) { OL.vault.used(pw); r.password = pw; }
      const entries = o.info.entries.filter((e) => !e.dir);
      // 解壓縮前：看清單有沒有偽裝檔名
      const pre = entries.flatMap((e) => OL.nameRisks(e.name).map((w) => ({ file: e.name, name: w })));
      if (r.purpose === 'test') {
        this.setMsg(r, '測試每個檔案…');
        if (o.legacy) { const x = await Z7.smartExtract(r.src, pw, null, { legacy: true }); r.status = x.failed.length ? 'fail' : 'done'; r.msg = x.failed.length ? x.error : '✅ ' + entries.length + ' 個檔案都完整'; return; }
        const t = await Z7.test(r.src, pw);
        r.status = t.ok ? 'done' : 'fail';
        r.msg = t.ok ? '✅ ' + entries.length + ' 個檔案都完整' : t.error;
        return;
      }
      this.setMsg(r, '解壓縮 ' + entries.length + ' 個檔案…');
      const ex = await Z7.smartExtract(r.src, pw, null, { legacy: o.legacy });
      let files = ex.files.filter((f) => !f.dir);
      if (!files.length) throw new Error(ex.error || '沒有解出任何檔案');
      // 解壓縮後：內建規則檢查內容
      this.setMsg(r, '檢查病毒規則…');
      const sc = OL.scan(files);
      sc.warnings = sc.warnings.concat(pre.filter((p) => !sc.warnings.some((w) => w.file === p.file && w.name === p.name)));
      if (sc.status !== 'clean') sc.status = sc.threats.length ? 'infected' : 'suspicious';
      OL.scanLog('解壓縮後', r.src.name, sc);
      if (r.purpose === 'scan') {
        r.status = 'done';
        r.msg = sc.status === 'clean' ? '✅ 沒有發現問題（' + files.length + ' 個檔案）' : '⚠️ ' + sc.threats.length + ' 個威脅、' + sc.warnings.length + ' 個可疑：' + sc.threats.concat(sc.warnings).slice(0, 2).map((x) => x.file + ' ' + x.name).join('；');
        return;
      }
      files = await OL.confirmThreats(files, sc, '「' + r.src.name + '」解壓縮後');
      if (r.purpose === 'convert7z' || r.purpose === 'convertzip') {
        const fmt = r.purpose === 'convert7z' ? '7z' : 'zip';
        this.setMsg(r, '壓縮成 ' + fmt.toUpperCase() + '…');
        const outs = await Z7.create(files.map((f) => ({ path: f.path, data: f.data })), { fmt, level: 3, password: pw || '', encryptNames: !!pw, name: stem });
        r.out = outs.map((x) => ({ path: x.name, data: x.data }));
        r.status = 'done';
        r.msg = '已轉成 ' + outs.map((x) => x.name + '（' + F.size(x.data.length) + '）').join('、') + (pw ? '，沿用原密碼' : '');
        return;
      }
      // 只有一層資料夾就不再多包一層
      const tops = new Set(files.map((f) => f.path.split('/')[0]));
      const single = tops.size === 1 && files.every((f) => f.path.includes('/'));
      r.out = files.map((f) => ({ path: single ? f.path : stem + '/' + f.path, data: f.data }));
      r.status = 'done';
      r.msg = '解出 ' + files.length + ' 個檔案（' + F.size(files.reduce((a, f) => a + f.data.length, 0)) + '）' + (ex.error ? '；' + ex.error : '') + (sc.status !== 'clean' ? '；病毒規則：' + sc.threats.length + ' 威脅、' + sc.warnings.length + ' 可疑' : '');
    },
    async save(r) {
      try {
        if (r.out.length === 1 || /\.(7z|zip)(\.\d{3})?$/.test(r.out[0].path) && r.out.every((x) => !x.path.includes('/'))) await OL.saveArchives(r.out.map((x) => ({ name: x.path, data: x.data })));
        else await OL.deliver(r.out, r.src.name.replace(/\.\w+$/, ''));
      } catch (e) { UI.toast(errMsg(e), 'err'); }
    },
    async saveAll() {
      const all = T.rows.filter((r) => r.out && r.out.length).flatMap((r) => r.out);
      try { await OL.deliver(all, '解壓縮結果'); } catch (e) { UI.toast(errMsg(e), 'err'); }
    },
  });

  // ====================================================================== 壓縮
  const C = { items: [] };
  App.register('compress', {
    render(main, arg) {
      bindDrop();
      if (arg && arg.files) this.add(arg.files);
      this.main = main;
      this.draw();
    },
    onFiles(files) { this.add(files); this.draw(); },
    add(files) { for (const it of OL.items(files)) if (!C.items.some((x) => x.path === it.path)) C.items.push(it); },
    draw() {
      const main = this.main;
      main.innerHTML = '';
      const pref = OL.LS.get('pref', {});
      const fmt = h('select', {}, [['zip', 'ZIP（最通用）'], ['7z', '7Z（壓得最小）'], ['tar.gz', 'TAR.GZ'], ['tar.xz', 'TAR.XZ'], ['tar.bz2', 'TAR.BZ2'], ['tar.zst', 'TAR.ZST'], ['tar', 'TAR（不壓縮）']].map(([k, t]) => h('option', { value: k, selected: (pref.fmt || 'zip') === k }, t)));
      const level = h('select', {}, [[0, '僅儲存（最快）'], [1, '最快'], [2, '快速'], [3, '標準'], [4, '較好'], [5, '最佳（最慢）']].map(([k, t]) => h('option', { value: k, selected: Number(pref.level == null ? 3 : pref.level) === k }, t)));
      const pw = h('input', { type: 'password', placeholder: '密碼（留空 = 不加密）', autocomplete: 'new-password' });
      const meter = h('div', { class: 'strength' }, h('i'));
      const meterTxt = h('small', { class: 'muted' });
      const upd = () => { const s = strength(pw.value); meter.firstChild.style.width = s.pct + '%'; meter.firstChild.style.background = s.color; meterTxt.textContent = pw.value ? s.text : ''; };
      pw.addEventListener('input', upd);
      const showPw = h('input', { type: 'checkbox', onchange: () => { pw.type = showPw.checked ? 'text' : 'password'; } });
      const encNames = h('input', { type: 'checkbox', checked: true });
      const zipCrypto = h('input', { type: 'checkbox' });
      const autoPw = h('input', { type: 'checkbox' });
      const vol = h('select', {}, [[0, '不分卷'], [10, '10 MB（Email 附件）'], [25, '25 MB（Gmail）'], [100, '100 MB'], [700, '700 MB（光碟）'], [-1, '自訂…']].map(([k, t]) => h('option', { value: k }, t)));
      const volCustom = h('input', { type: 'number', min: 1, placeholder: 'MB', style: { width: '90px', display: 'none' } });
      vol.onchange = () => { volCustom.style.display = vol.value === '-1' ? '' : 'none'; };
      const name = h('input', { value: this.defName(), placeholder: '壓縮檔名稱' });
      const each = h('input', { type: 'checkbox' });
      const scan = h('input', { type: 'checkbox', checked: true });
      const testAfter = h('input', { type: 'checkbox', checked: true });
      const total = C.items.reduce((a, it) => a + it.file.size, 0);
      main.append(card('🗜️ 壓縮',
        h('div', { class: 'row-flex' },
          h('button', { class: 'primary', onclick: async () => { const f = await OL.pick('any', true); if (f.length) { this.add(f); this.draw(); } } }, '➕ 加入檔案'),
          !P.mobileApp ? h('button', { onclick: async () => { const f = await OL.pick('any', true, true); if (f.length) { this.add(f); this.draw(); } } }, '📁 加入資料夾') : null,
          C.items.length ? h('button', { onclick: () => { C.items = []; this.draw(); } }, '清空') : null,
          h('span', { class: 'muted small' }, C.items.length ? C.items.length + ' 個檔案，共 ' + F.size(total) : '')),
        C.items.length ? h('div', { class: 'srclist' }, C.items.slice(0, 200).map((it, i) => h('div', { class: 'srcitem' }, h('span', {}, F.icon(it.path, false)), h('span', { class: 'grow' }, it.path), h('small', { class: 'muted' }, F.size(it.file.size)), h('button', { onclick: () => { C.items.splice(i, 1); this.draw(); } }, '✕'))), C.items.length > 200 ? h('div', { class: 'muted small' }, '…還有 ' + (C.items.length - 200) + ' 個') : null)
          : h('p', { class: 'hint' }, P.mobileApp ? '按「加入檔案」選擇要壓縮的檔案。' : '把檔案或資料夾拖進這個視窗，或按上面的按鈕。'),
        h('div', { class: 'form grid2 wf' },
          h('label', {}, '格式', fmt), h('label', {}, '壓縮等級', level),
          h('label', {}, '名稱', name), h('label', {}, '分卷', h('div', { class: 'row-flex' }, vol, volCustom)),
          h('label', {}, '密碼', h('div', { class: 'row-flex' }, pw,
            h('button', { title: '產生強密碼', onclick: () => { pw.value = genPw(16); pw.type = 'text'; showPw.checked = true; upd(); } }, '🎲'),
            h('button', { title: '從密碼庫選', onclick: () => this.pickVault((p) => { pw.value = p; upd(); }) }, '🔑'))),
          h('div', {}, meter, meterTxt, h('label', { class: 'small' }, showPw, ' 顯示密碼'))),
        h('div', { class: 'opts' },
          h('label', {}, encNames, ' 7Z 連檔名一起加密（沒有密碼看不到裡面有什麼）'),
          h('label', {}, zipCrypto, ' ZIP 改用傳統加密 ZipCrypto（相容很舊的解壓縮軟體，但比較不安全）'),
          h('label', {}, autoPw, ' 每個壓縮檔自動產生不同的新密碼（完成後顯示並存進密碼庫）'),
          h('label', {}, each, ' 每個項目分開壓縮成各自的壓縮檔'),
          h('label', {}, scan, ' 壓縮前先檢查病毒規則（有威脅就不壓縮）'),
          h('label', {}, testAfter, ' 壓縮後自動測試一次')),
        h('div', { class: 'row-flex', style: { marginTop: '12px' } }, h('button', { class: 'primary big', id: 'btnCompress', disabled: !C.items.length, onclick: async () => {
          const opt = { fmt: fmt.value, level: Number(level.value), password: pw.value, encryptNames: encNames.checked, zipCrypto: zipCrypto.checked };
          OL.LS.set('pref', { fmt: opt.fmt, level: opt.level });
          const mb = vol.value === '-1' ? Number(volCustom.value || 0) : Number(vol.value);
          opt.volume = mb > 0 ? mb * 1024 * 1024 : 0;
          if (opt.password && !/^(zip|7z)$/.test(opt.fmt)) { UI.toast('TAR 系列不能加密，請改選 ZIP 或 7Z', 'err'); return; }
          if (autoPw.checked && !/^(zip|7z)$/.test(opt.fmt)) { UI.toast('自動產生密碼只適用 ZIP 或 7Z', 'err'); return; }
          await this.run(opt, { name: name.value || 'archive', each: each.checked, scan: scan.checked, test: testAfter.checked, autoPw: autoPw.checked });
        } }, '🗜️ 開始壓縮')),
        privacy()));
      upd();
    },
    defName() {
      if (!C.items.length) return '壓縮檔';
      const tops = [...new Set(C.items.map((it) => it.path.split('/')[0]))];
      return tops.length === 1 ? tops[0].replace(/\.[^.]+$/, '') : '壓縮檔';
    },
    async run(opt, o) {
      const busy = OL.busy('讀取檔案…');
      try {
        const groups = o.each ? [...new Set(C.items.map((it) => it.path.split('/')[0]))].map((t) => ({ name: t.replace(/\.[^.]+$/, ''), items: C.items.filter((it) => it.path.split('/')[0] === t) })) : [{ name: o.name, items: C.items }];
        const results = [];
        for (const g of groups) {
          busy.set('讀取「' + g.name + '」…');
          const data = [];
          for (const it of g.items) data.push({ path: it.path, data: await Z7.bytes(it.file) });
          if (o.scan) {
            busy.set('檢查病毒規則…');
            const sc = OL.scan(data);
            OL.scanLog('壓縮前', g.name, sc);
            if (sc.threats.length) { busy.close(); await UI.alert('「' + g.name + '」裡發現威脅，沒有壓縮：\n' + sc.threats.map((t) => t.file + '：' + t.name).join('\n'), '⛔ 發現病毒或木馬'); return; }
          }
          const password = o.autoPw ? genPw(16) : opt.password;
          busy.set('壓縮「' + g.name + '」（' + g.items.length + ' 個檔案）…');
          const outs = await Z7.create(data, Object.assign({}, opt, { password, name: g.name }));
          if (o.test) {
            busy.set('測試壓縮檔…');
            const src = { name: outs[0].name, parts: outs.map((x) => new File([x.data], x.name)) };
            const t = await Z7.test(src, password);
            if (!t.ok) throw new Error('壓縮後測試失敗：' + t.error);
          }
          if (password) OL.vault.add(password, g.name + '.' + opt.fmt, o.autoPw ? '自動產生' : '壓縮時使用');
          results.push({ g, outs, password });
          OL.stat('jobs_today');
        }
        busy.close();
        const before = C.items.reduce((a, it) => a + it.file.size, 0);
        const after = results.reduce((a, r) => a + r.outs.reduce((b, x) => b + x.data.length, 0), 0);
        await new Promise((res) => UI.dialog({ title: '✅ 壓縮完成', width: '560px',
          body: h('div', {}, h('p', {}, F.size(before) + ' → ' + F.size(after) + (before ? '（' + Math.round(after / before * 100) + '%）' : '')),
            h('ul', {}, results.map((r) => h('li', {}, r.outs.map((x) => x.name).join('、'), (r.password && o.autoPw ? h('div', { class: 'pw-show' }, '密碼：', h('code', {}, r.password), h('button', { onclick: () => navigator.clipboard && navigator.clipboard.writeText(r.password).then(() => UI.toast('已複製密碼', 'ok')) }, '複製')) : null)))),
            o.autoPw ? h('p', { class: 'hint small' }, '密碼已存進密碼庫（分類「自動產生」）。') : null),
          buttons: [{ text: '關閉' }, { text: '💾 儲存壓縮檔', cls: 'primary', onclick: async () => { for (const r of results) await OL.saveArchives(r.outs); } }], onClose: res }));
      } catch (e) { busy.close(); UI.toast(errMsg(e), 'err'); }
    },
    pickVault(cb) {
      const list = OL.vault.list();
      if (!list.length) { UI.toast('密碼庫是空的', 'err'); return; }
      let close;
      close = UI.dialog({ title: '🔑 從密碼庫選', width: '480px', body: h('div', { class: 'pick-list' }, list.map((v) => h('div', { class: 'srcitem', style: { cursor: 'pointer' }, onclick: () => { cb(v.password); close(); } }, h('span', {}, v.fav ? '⭐' : '🔑'), h('span', { class: 'grow' }, v.note || '（未命名）'), h('small', { class: 'muted' }, v.category)))), buttons: [{ text: '取消' }] });
    },
  });

  function genPw(n) {
    const cs = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%&*?';
    const r = crypto.getRandomValues(new Uint32Array(n));
    return [...r].map((x) => cs[x % cs.length]).join('');
  }
  function strength(p) {
    let s = 0;
    if (p.length >= 8) s++; if (p.length >= 12) s++; if (p.length >= 16) s++;
    if (/[a-z]/.test(p) && /[A-Z]/.test(p)) s++; if (/\d/.test(p)) s++; if (/[^A-Za-z0-9]/.test(p)) s++;
    if (/^(\d+|[a-z]+)$/i.test(p) && p.length < 10) s = Math.min(s, 1);
    const lv = s <= 1 ? 0 : s <= 3 ? 1 : s <= 4 ? 2 : 3;
    return { pct: [20, 45, 75, 100][lv], color: ['#d9534f', '#f0ad4e', '#5bc0de', '#3c9a5f'][lv], text: ['弱', '普通', '強', '很強'][lv], level: lv };
  }
  OL.strength = strength;
  OL.genPw = genPw;

  // ====================================================================== 壓縮包瀏覽
  const B = { src: null, info: null, password: '', cwd: '', sel: new Set(), sort: 'name', asc: true, q: '', legacy: false, data: null };
  App.register('browse', {
    async render(main, arg) {
      bindDrop();
      this.main = main;
      if (arg && arg.files) await this.open(arg.files);
      else this.draw();
    },
    onFiles(files) { this.open(files); },
    async open(files) {
      const g = Z7.group(files)[0];
      if (!g) return;
      const busy = OL.busy('開啟「' + g.name + '」…');
      try {
        let o = await Z7.open(g, OL.vault.candidates());
        busy.close();
        while (o.needPassword) {
          const ans = await OL.askPassword(g.name);
          if (!ans) return this.draw();
          o = await Z7.open(g, [ans.password]);
          if (!o.needPassword && ans.keep) OL.vault.add(ans.password, g.name);
          if (o.needPassword) UI.toast('密碼不對', 'err');
        }
        Object.assign(B, { src: g, info: o.info, password: o.password || '', cwd: '', sel: new Set(), q: '', legacy: !!o.legacy, cache: new Map() });
      } catch (e) {
        busy.close();
        if (/損壞/.test(errMsg(e))) { if (await UI.confirm('這個壓縮檔有損壞，無法直接開啟。要用「修復取回」救回完整的檔案嗎？', '修復取回')) App.go('tasks', { files }); }
        else UI.toast(errMsg(e), 'err');
      }
      this.draw();
    },
    /** 目前資料夾的項目 */
    view() {
      const es = B.info.entries;
      const map = new Map();
      const pre = B.cwd ? B.cwd + '/' : '';
      for (const e of es) {
        if (B.q) { if (!e.dir && e.name.toLowerCase().includes(B.q.toLowerCase())) map.set(e.name, { name: e.name, label: e.name, dir: false, size: e.size, mtime: e.mtime, e }); continue; }
        if (!e.name.startsWith(pre) || e.name === B.cwd) continue;
        const rest = e.name.slice(pre.length);
        const first = rest.split('/')[0];
        const full = pre + first;
        const isDir = rest.includes('/') || e.dir;
        const cur = map.get(full);
        if (isDir) { const c = cur || { name: full, label: first, dir: true, size: 0, mtime: 0, n: 0 }; if (!e.dir) { c.size += e.size; c.n++; } c.mtime = Math.max(c.mtime, e.mtime || 0); map.set(full, c); }
        else map.set(full, { name: full, label: first, dir: false, size: e.size, mtime: e.mtime, e });
      }
      const arr = [...map.values()];
      const k = B.sort;
      arr.sort((a, b) => (b.dir - a.dir) || ((k === 'size' ? a.size - b.size : k === 'mtime' ? (a.mtime || 0) - (b.mtime || 0) : a.label.localeCompare(b.label, 'zh-Hant')) * (B.asc ? 1 : -1)));
      return arr;
    },
    draw() {
      const main = this.main;
      main.innerHTML = '';
      if (!B.src) {
        main.append(card('📂 壓縮包瀏覽', h('p', {}, '把壓縮檔當成資料夾打開：雙擊進入資料夾、點一下檔案就能預覽文字與圖片，勾選需要的檔案再提取。'),
          h('button', { class: 'primary big', onclick: async () => { const f = await OL.pick('any', true); if (f.length) this.open(f); } }, '📂 選擇壓縮檔'), privacy()));
        return;
      }
      const items = this.view();
      const crumbs = h('div', { class: 'crumbs' }, h('a', { onclick: () => { B.cwd = ''; B.q = ''; this.draw(); } }, '📦 ' + B.src.name),
        B.cwd ? B.cwd.split('/').map((p, i, arr) => [' / ', h('a', { onclick: () => { B.cwd = arr.slice(0, i + 1).join('/'); this.draw(); } }, p)]) : null);
      const th = (k, t) => h('th', { class: 'sort', onclick: () => { if (B.sort === k) B.asc = !B.asc; else { B.sort = k; B.asc = true; } this.draw(); } }, t + (B.sort === k ? (B.asc ? ' ▲' : ' ▼') : ''));
      const pv = h('div', { class: 'preview' }, h('p', { class: 'muted' }, '點一下檔案可以預覽'));
      const tbl = h('table', { class: 'pend' },
        h('tr', {}, h('th', {}, h('input', { type: 'checkbox', onchange: (e) => { items.forEach((it) => (e.target.checked ? B.sel.add(it.name) : B.sel.delete(it.name))); this.draw(); } })), th('name', '名稱'), th('size', '大小'), th('mtime', '修改時間')),
        B.cwd && !B.q ? h('tr', { ondblclick: () => { B.cwd = B.cwd.split('/').slice(0, -1).join('/'); this.draw(); } }, h('td'), h('td', {}, '📁 ..'), h('td'), h('td')) : null,
        items.map((it) => h('tr', { class: B.sel.has(it.name) ? 'sel' : '',
          onclick: () => { if (!it.dir) this.preview(it, pv); },
          ondblclick: () => { if (it.dir) { B.cwd = it.name; this.draw(); } else this.extract([it.name]); } },
          h('td', { onclick: (e) => e.stopPropagation() }, h('input', { type: 'checkbox', checked: B.sel.has(it.name), onchange: (e) => { if (e.target.checked) B.sel.add(it.name); else B.sel.delete(it.name); this.draw(); } })),
          h('td', {}, (it.dir ? '📁 ' : F.icon(it.name, false) + ' ') + it.label, it.e && it.e.encrypted ? ' 🔒' : '', !it.dir && OL.nameRisks(it.name).length ? h('span', { class: 'pill bad', title: OL.nameRisks(it.name).join('、') }, '可疑') : null),
          h('td', { class: 'small' }, it.dir ? (it.n || 0) + ' 個檔案' : F.size(it.size)), h('td', { class: 'small' }, it.mtime ? new Date(it.mtime).toLocaleString('zh-TW', { hour12: false }) : ''))));
      const files = B.info.entries.filter((e) => !e.dir);
      const isZip = /zip/.test(B.info.type) && !B.legacy && B.src.parts.length === 1;
      main.append(card(null,
        h('div', { class: 'row-flex' }, h('h2', { class: 'grow', style: { margin: 0 } }, '📂 ' + B.src.name),
          h('span', { class: 'muted small' }, (B.info.type || '').toUpperCase() + '・' + files.length + ' 個檔案・' + F.size(files.reduce((a, e) => a + e.size, 0)) + (B.password ? '・🔒 已解鎖' : '') + (B.legacy ? '・舊編碼檔名已修正' : '')),
          h('button', { onclick: async () => { const f = await OL.pick('any', true); if (f.length) this.open(f); } }, '開啟其他')),
        h('div', { class: 'row-flex' }, crumbs, h('span', { class: 'grow' }),
          h('input', { type: 'search', placeholder: '🔍 搜尋檔名', value: B.q, oninput: (e) => { B.q = e.target.value; clearTimeout(this.qt); this.qt = setTimeout(() => this.draw(), 300); } })),
        h('div', { class: 'row-flex' },
          h('button', { class: 'primary', disabled: !B.sel.size, onclick: () => this.extract([...B.sel]) }, '📤 提取所選（' + B.sel.size + '）'),
          h('button', { onclick: () => this.extract(null) }, '📤 全部解壓縮'),
          h('button', { onclick: () => this.test() }, '✅ 測試'),
          h('button', { onclick: () => this.scan() }, '🛡️ 檢查病毒規則'),
          isZip ? h('button', { onclick: (e) => UI.menu(e.currentTarget, [
            { text: '➕ 加入檔案', run: async () => { const f = await OL.pick('any', true); if (f.length) this.edit({ add: f.map((x) => ({ path: (B.cwd ? B.cwd + '/' : '') + x.name, file: x })) }); } },
            { text: '✏️ 改名所選', run: () => this.rename() },
            { text: '🗑️ 刪除所選', run: () => this.del() },
          ]) }, '✏️ 編輯 ZIP ▾') : null),
        h('div', { class: 'browse-split' }, h('div', { class: 'tbl-wrap flist' }, tbl), pv)));
    },
    async preview(it, pv) {
      pv.innerHTML = '';
      pv.append(h('div', { class: 'pv-head' }, h('b', {}, it.label), h('small', { class: 'muted' }, ' ' + F.size(it.size))), h('p', { class: 'muted' }, '讀取中…'));
      try {
        if (it.size > 30 * 1024 * 1024) throw new Error('檔案超過 30 MB，請直接提取');
        const f = await this.member(it.name);
        pv.lastChild.remove();
        const ext = it.name.toLowerCase().split('.').pop();
        if (/^(png|jpe?g|gif|webp|bmp|svg|ico|avif)$/.test(ext)) pv.append(h('img', { src: URL.createObjectURL(new Blob([f.data], { type: ext === 'svg' ? 'image/svg+xml' : 'image/' + (ext === 'jpg' ? 'jpeg' : ext) })), style: { maxWidth: '100%' } }));
        else if (/^(txt|md|csv|json|xml|html?|css|js|ts|py|java|c|cpp|h|cs|ini|cfg|log|yml|yaml|bat|sh|sql|srt|ass|php|rb|go|rs|vue|tsv)$/.test(ext) || isText(f.data)) pv.append(h('pre', { class: 'pv-text' }, decodeText(f.data.subarray(0, 200000))));
        else pv.append(h('p', { class: 'muted' }, '這種檔案不能預覽，可以提取後再開啟。'), h('p', { class: 'small' }, '前 64 位元組：' + [...f.data.subarray(0, 64)].map((b) => b.toString(16).padStart(2, '0')).join(' ')));
        pv.append(h('div', { class: 'acts' }, h('button', { onclick: () => OL.deliver([{ path: it.label, data: f.data }]) }, '💾 儲存這個檔案'), h('button', { onclick: async () => { const hs = await Z7.hash(f.data, ['CRC32', 'SHA256']); UI.alert('CRC32：' + hs.CRC32 + '\nSHA-256：' + hs.SHA256, '#️⃣ ' + it.label); } }, '#️⃣ 校驗碼')));
      } catch (e) { pv.lastChild.textContent = '❌ ' + errMsg(e); }
    },
    async member(name) {
      if (B.cache.has(name)) return B.cache.get(name);
      const r = await Z7.smartExtract(B.src, B.password, [name], { legacy: B.legacy });
      const f = r.files.find((x) => !x.dir && (x.path === name || x.path.endsWith('/' + name.split('/').pop())));
      if (!f) throw new Error(r.error || '讀不到這個檔案');
      B.cache.set(name, f);
      return f;
    },
    async extract(members) {
      const busy = OL.busy('解壓縮…');
      try {
        const r = await Z7.smartExtract(B.src, B.password, members, { legacy: B.legacy });
        busy.close();
        let files = r.files.filter((f) => !f.dir);
        if (!files.length) throw new Error(r.error || '沒有解出檔案');
        const sc = OL.scan(files);
        OL.scanLog('解壓縮後', B.src.name, sc);
        files = await OL.confirmThreats(files, sc, '解壓縮後');
        if (B.cwd && members) files = files.map((f) => ({ path: f.path.startsWith(B.cwd + '/') ? f.path.slice(B.cwd.length + 1) : f.path, data: f.data }));
        OL.stat('jobs_today');
        await OL.deliver(files, B.src.name.replace(/\.[^.]+$/, ''));
        if (r.error) UI.toast(r.error, 'err');
      } catch (e) { busy.close(); UI.toast(errMsg(e), 'err'); }
    },
    async test() {
      const busy = OL.busy('測試中…');
      try {
        let ok, msg;
        if (B.legacy) { const r = await Z7.smartExtract(B.src, B.password, null, { legacy: true }); ok = !r.failed.length; msg = r.error; }
        else { const t = await Z7.test(B.src, B.password); ok = t.ok; msg = t.error; }
        busy.close();
        UI.alert(ok ? '✅ 所有檔案都完整，沒有錯誤。' : '❌ ' + msg, '測試結果');
      } catch (e) { busy.close(); UI.toast(errMsg(e), 'err'); }
    },
    async scan() {
      const busy = OL.busy('解開並檢查病毒規則…');
      try {
        const r = await Z7.smartExtract(B.src, B.password, null, { legacy: B.legacy });
        const sc = OL.scan(r.files.filter((f) => !f.dir));
        OL.scanLog('手動檢查', B.src.name, sc);
        busy.close();
        UI.alert(sc.status === 'clean' ? '✅ 沒有發現問題（' + sc.files + ' 個檔案）' : sc.threats.concat(sc.warnings).map((x) => (sc.threats.includes(x) ? '⛔ ' : '⚠️ ') + x.file + '：' + x.name).join('\n'), '🛡️ 病毒規則檢查');
      } catch (e) { busy.close(); UI.toast(errMsg(e), 'err'); }
    },
    async edit(op) {
      const busy = OL.busy('修改壓縮檔…');
      try {
        if (op.add) op.add = await Promise.all(op.add.map(async (x) => ({ path: x.path, data: await Z7.bytes(x.file) })));
        const data = await Z7.edit(B.src, B.password, op);
        const f = new File([data], B.src.name);
        B.src = { name: B.src.name, parts: [f] };
        const o = await Z7.open(B.src, [B.password]);
        B.info = o.info; B.sel = new Set(); B.cache = new Map();
        busy.close();
        this.draw();
        if (await UI.confirm('ZIP 已修改（' + B.info.entries.filter((e) => !e.dir).length + ' 個檔案）。要儲存修改後的壓縮檔嗎？', '💾 儲存')) await OL.saveArchives([{ name: B.src.name, data }]);
      } catch (e) { busy.close(); UI.toast(errMsg(e), 'err'); }
    },
    async rename() {
      const names = [...B.sel];
      if (names.length !== 1) { UI.toast('請只勾選一個要改名的項目', 'err'); return; }
      const old = names[0];
      const nn = await UI.prompt('新的名稱', old.split('/').pop(), '✏️ 改名');
      if (!nn || nn === old.split('/').pop()) return;
      const to = old.split('/').slice(0, -1).concat(nn).join('/');
      const ren = {};
      for (const e of B.info.entries) if (e.name === old || e.name.startsWith(old + '/')) ren[e.name] = to + e.name.slice(old.length);
      this.edit({ rename: ren });
    },
    async del() {
      const names = [...B.sel];
      if (!names.length) { UI.toast('請先勾選要刪除的項目', 'err'); return; }
      if (!(await UI.confirm('從 ZIP 裡刪除 ' + names.length + ' 個項目？（原本的壓縮檔不會被改，要另外儲存修改後的檔案）', '刪除'))) return;
      this.edit({ delete: names });
    },
  });
  function isText(u8) { const n = Math.min(u8.length, 2000); let bad = 0; for (let i = 0; i < n; i++) { const c = u8[i]; if (c === 0) return false; if (c < 9 || (c > 13 && c < 32)) bad++; } return bad < n * 0.02; }
  function decodeText(u8) { try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch (e) { try { return new TextDecoder('big5').decode(u8); } catch (e2) { return new TextDecoder('latin1').decode(u8); } } }

  // ====================================================================== 工具箱
  const TOOLS = [['hash', '#️⃣ 檔案校驗'], ['compare', '⚖️ 資料對比'], ['search', '🔍 跨包搜尋'], ['repair', '🛠️ 修復取回'], ['convert', '🔄 格式轉換']];
  App.register('toolbox', {
    render(main, arg) {
      bindDrop();
      const tool = (arg && (arg.tool || (typeof arg === 'string' ? arg : ''))) || 'hash';
      this.main = main;
      main.append(h('div', { class: 'card' }, h('div', { class: 'quick-grid tools' }, TOOLS.map(([k, t]) => h('button', { class: 'qbtn' + (k === tool ? ' on' : ''), 'data-t': k, onclick: () => this.show(k) }, h('b', {}, t))))));
      this.body = h('div');
      main.append(this.body);
      this.show(tool);
    },
    show(k) {
      this.tool = k;
      UI.$$('.tools .qbtn', this.main).forEach((b) => b.classList.toggle('on', b.dataset.t === k));
      this.body.innerHTML = '';
      this[k]();
    },
    onFiles(files) { if (this.tool === 'hash') this.hashFiles(files); else if (this.tool === 'repair') App.go('tasks', { files }); else return false; return true; },
    hash() {
      const algos = ['CRC32', 'MD5', 'SHA1', 'SHA256', 'SHA512'];
      this.algoBox = algos.map((a) => h('input', { type: 'checkbox', value: a, checked: a === 'CRC32' || a === 'SHA256' }));
      this.hashOut = h('div');
      this.body.append(card('#️⃣ 檔案校驗',
        h('p', { class: 'hint' }, '算出檔案的校驗碼，確認下載或傳送後內容完全一樣。可以存成 .sha256 校驗清單，之後用「驗證校驗清單」比對。'),
        h('div', { class: 'row-flex' }, algos.map((a, i) => h('label', {}, this.algoBox[i], ' ' + a.replace('SHA', 'SHA-').replace('SHA-1', 'SHA-1')))),
        h('div', { class: 'row-flex' }, h('button', { class: 'primary', onclick: async () => { const f = await OL.pick('any', true); if (f.length) this.hashFiles(f); } }, '選擇檔案計算'),
          h('button', { onclick: () => this.verify() }, '✅ 驗證校驗清單')),
        this.hashOut));
    },
    async hashFiles(files) {
      const algos = this.algoBox.filter((x) => x.checked).map((x) => x.value);
      if (!algos.length) { UI.toast('請至少勾選一種演算法', 'err'); return; }
      const busy = OL.busy('計算中…');
      const rows = [];
      try {
        for (const f of files) { busy.set('計算 ' + f.name + '…'); rows.push({ name: f.name, size: f.size, h: await Z7.hash(f, algos) }); }
      } catch (e) { UI.toast(errMsg(e), 'err'); }
      busy.close();
      this.hashOut.innerHTML = '';
      this.hashOut.append(h('div', { class: 'tbl-wrap' }, h('table', { class: 'pend' }, h('tr', {}, h('th', {}, '檔案'), algos.map((a) => h('th', {}, a))),
        rows.map((r) => h('tr', {}, h('td', {}, r.name, h('div', { class: 'muted small' }, F.size(r.size))), algos.map((a) => h('td', { class: 'hash' }, r.h[a])))))),
        h('div', { class: 'row-flex' }, algos.filter((a) => a !== 'CRC32').map((a) => h('button', { onclick: () => P.saveText(rows.map((r) => r.h[a].toLowerCase() + ' *' + r.name).join('\n') + '\n', (rows.length === 1 ? rows[0].name : '校驗清單') + '.' + a.toLowerCase(), 'text/plain') }, '💾 存成 .' + a.toLowerCase()))));
    },
    async verify() {
      const sum = await OL.pick('any', false);
      if (!sum.length) return;
      const text = await sum[0].text();
      const lines = text.split(/\r?\n/).map((l) => /^([0-9a-fA-F]{8,128})\s+\*?(.+)$/.exec(l.trim())).filter(Boolean);
      if (!lines.length) { UI.toast('這不是校驗清單（.sha256、.md5…）', 'err'); return; }
      UI.toast('請選擇清單裡的檔案（可以一次全選）', '');
      const files = await OL.pick('any', true);
      const by = new Map(files.map((f) => [f.name, f]));
      const len = lines[0][1].length;
      const algo = { 8: 'CRC32', 32: 'MD5', 40: 'SHA1', 64: 'SHA256', 128: 'SHA512' }[len] || 'SHA256';
      const busy = OL.busy('驗證中…');
      const res = [];
      for (const m of lines) {
        const f = by.get(m[2].split(/[\\/]/).pop());
        if (!f) { res.push([m[2], '⚪ 沒有選到這個檔案']); continue; }
        const hs = await Z7.hash(f, [algo]);
        res.push([m[2], hs[algo].toLowerCase() === m[1].toLowerCase() ? '✅ 相符' : '❌ 不相符（內容不一樣）']);
      }
      busy.close();
      this.hashOut.innerHTML = '';
      this.hashOut.append(h('table', { class: 'pend' }, h('tr', {}, h('th', {}, '檔案'), h('th', {}, algo + ' 驗證結果')), res.map(([n, r]) => h('tr', { class: /❌/.test(r) ? 'bad' : /✅/.test(r) ? 'ok' : '' }, h('td', {}, n), h('td', {}, r)))));
    },
    compare() {
      const out = h('div');
      const pick = async (side) => { const f = await OL.pick('any', true); if (f.length) { this['cmp' + side] = Z7.group(f)[0]; this.compare2(out); } };
      this.cmpA = this.cmpA || null; this.cmpB = this.cmpB || null;
      this.body.append(card('⚖️ 資料對比', h('p', { class: 'hint' }, '比較兩個壓縮檔：哪些檔案一樣、哪些不一樣、哪些只有一邊有（用大小與 CRC 比對）。'),
        h('div', { class: 'row-flex' }, h('button', { class: 'primary', onclick: () => pick('A') }, '選擇壓縮檔 A'), h('button', { class: 'primary', onclick: () => pick('B') }, '選擇壓縮檔 B')), out));
      this.compare2(out);
    },
    async compare2(out) {
      out.innerHTML = '';
      out.append(h('p', {}, 'A：', h('b', {}, this.cmpA ? this.cmpA.name : '（未選）'), '　B：', h('b', {}, this.cmpB ? this.cmpB.name : '（未選）')));
      if (!this.cmpA || !this.cmpB) return;
      const busy = OL.busy('讀取兩個壓縮檔…');
      try {
        const la = await this.listOf(this.cmpA), lb = await this.listOf(this.cmpB);
        busy.close();
        const ma = new Map(la.map((e) => [e.name, e])), mb = new Map(lb.map((e) => [e.name, e]));
        const names = [...new Set([...ma.keys(), ...mb.keys()])].sort();
        const rows = names.map((n) => { const a = ma.get(n), b = mb.get(n); const st = !a ? 'onlyB' : !b ? 'onlyA' : a.size === b.size && (!a.crc || !b.crc || a.crc === b.crc) ? 'same' : 'diff'; return { n, a, b, st }; });
        const cnt = (s) => rows.filter((r) => r.st === s).length;
        const lab = { same: '相同', diff: '不同', onlyA: '只有 A', onlyB: '只有 B' };
        out.append(h('div', { class: 'row-flex' }, Object.keys(lab).map((s) => h('span', { class: 'chip c-' + s }, lab[s] + ' ' + cnt(s))),
          h('button', { onclick: () => P.saveText('檔案,狀態,A大小,B大小\n' + rows.map((r) => '"' + r.n + '",' + lab[r.st] + ',' + (r.a ? r.a.size : '') + ',' + (r.b ? r.b.size : '')).join('\n'), '資料對比.csv') }, '💾 匯出 CSV')),
          h('div', { class: 'tbl-wrap' }, h('table', { class: 'pend cmp' }, h('tr', {}, h('th', {}, '檔案'), h('th', {}, '狀態'), h('th', {}, 'A'), h('th', {}, 'B')),
            rows.filter((r) => r.st !== 'same').concat(rows.filter((r) => r.st === 'same')).map((r) => h('tr', { class: 'c-' + r.st }, h('td', {}, r.n), h('td', {}, lab[r.st]), h('td', { class: 'small' }, r.a ? F.size(r.a.size) : '—'), h('td', { class: 'small' }, r.b ? F.size(r.b.size) : '—'))))));
      } catch (e) { busy.close(); out.append(h('p', { class: 'err-msg' }, errMsg(e))); }
    },
    async listOf(src) {
      let o = await Z7.open(src, OL.vault.candidates());
      if (o.needPassword) { const a = await OL.askPassword(src.name); if (!a) throw new Error(src.name + '：需要密碼'); o = await Z7.open(src, [a.password]); if (o.needPassword) throw new Error(src.name + '：密碼不對'); }
      return o.info.entries.filter((e) => !e.dir);
    },
    search() {
      const q = h('input', { placeholder: '要找的檔名（可以只打一部分，例如 報價 或 .xlsx）' });
      const out = h('div');
      this.body.append(card('🔍 跨包搜尋', h('p', { class: 'hint' }, '一次在很多個壓縮檔裡找檔案，找到後可以直接提取。'),
        h('div', { class: 'row-flex' }, q, h('button', { class: 'primary', onclick: async () => {
          if (!q.value.trim()) { UI.toast('請輸入要找的檔名', 'err'); return; }
          const f = await OL.pick('any', true);
          if (!f.length) return;
          const busy = OL.busy('搜尋中…');
          const hits = [];
          for (const g of Z7.group(f)) {
            busy.set('搜尋 ' + g.name + '…');
            try { const o = await Z7.open(g, OL.vault.candidates()); if (o.needPassword) { hits.push({ g, err: '需要密碼，略過' }); continue; } for (const e of o.info.entries) if (!e.dir && e.name.toLowerCase().includes(q.value.trim().toLowerCase())) hits.push({ g, e, o }); }
            catch (e) { hits.push({ g, err: errMsg(e) }); }
          }
          busy.close();
          out.innerHTML = '';
          const found = hits.filter((x) => x.e);
          out.append(h('p', {}, '在 ' + Z7.group(f).length + ' 個壓縮檔裡找到 ' + found.length + ' 個符合的檔案'),
            h('div', { class: 'tbl-wrap' }, h('table', { class: 'pend' }, h('tr', {}, h('th', {}, '壓縮檔'), h('th', {}, '檔案'), h('th', {}, '大小'), h('th', {})),
              hits.map((x) => (x.err ? h('tr', { class: 'bad' }, h('td', {}, x.g.name), h('td', { colspan: 3 }, x.err)) : h('tr', {}, h('td', {}, x.g.name), h('td', {}, x.e.name), h('td', { class: 'small' }, F.size(x.e.size)),
                h('td', {}, h('button', { onclick: async () => { const r = await Z7.smartExtract(x.g, x.o.password, [x.e.name], { legacy: x.o.legacy }); const fs = r.files.filter((y) => !y.dir); if (fs.length) OL.deliver([{ path: x.e.name.split('/').pop(), data: fs[0].data }]); else UI.toast(r.error || '提取失敗', 'err'); } }, '📤 提取'))))))));
        } }, '選擇壓縮檔並搜尋')), out));
    },
    repair() {
      this.body.append(card('🛠️ 修復取回', h('p', {}, '壓縮檔下載不完整或中段損壞時，修復取回會略過壞掉的部分，救回所有完整（CRC 正確）的檔案。ZIP 會逐一掃描每個檔案標頭，不需要完整的目錄。'),
        h('button', { class: 'primary big', onclick: async () => { const f = await OL.pick('any', true); if (!f.length) return; T.rows.push(...Z7.group(f).map((g) => ({ id: ++rowSeq, src: g, purpose: 'repair', password: '', encoding: 'auto', status: 'wait', msg: '', sel: true, out: null }))); App.go('tasks'); } }, '選擇損壞的壓縮檔')));
    },
    convert() {
      const fmt = h('select', {}, [['7z', '7Z'], ['zip', 'ZIP'], ['tar.gz', 'TAR.GZ'], ['tar.xz', 'TAR.XZ']].map(([k, t]) => h('option', { value: k }, t)));
      const keep = h('input', { type: 'checkbox', checked: true });
      const npw = h('input', { type: 'password', placeholder: '新密碼（留空 = 沿用或不加密）' });
      this.body.append(card('🔄 格式轉換', h('p', { class: 'hint' }, '把 RAR、ZIP、TAR… 轉成其他格式，例如舊 RAR 轉成 7Z 或 ZIP。轉換時會檢查病毒規則。'),
        h('div', { class: 'form grid2 wf' }, h('label', {}, '轉成', fmt), h('label', {}, '新密碼', npw)), h('label', {}, keep, ' 原本有密碼就沿用'),
        h('div', { class: 'row-flex', style: { marginTop: '10px' } }, h('button', { class: 'primary big', onclick: async () => {
          const f = await OL.pick('any', true);
          if (!f.length) return;
          for (const g of Z7.group(f)) {
            const busy = OL.busy('轉換 ' + g.name + '…');
            try {
              let o = await Z7.open(g, OL.vault.candidates());
              if (o.needPassword) { busy.close(); const a = await OL.askPassword(g.name); if (!a) continue; o = await Z7.open(g, [a.password]); if (o.needPassword) { UI.toast('密碼不對', 'err'); continue; } }
              const ex = await Z7.smartExtract(g, o.password, null, { legacy: o.legacy });
              let files = ex.files.filter((x) => !x.dir);
              const sc = OL.scan(files); OL.scanLog('轉換', g.name, sc);
              busy.close();
              files = await OL.confirmThreats(files, sc, '轉換時');
              const password = npw.value || (keep.checked ? o.password : '');
              if (password && !/^(zip|7z)$/.test(fmt.value)) { UI.toast('TAR 系列不能加密', 'err'); continue; }
              const b2 = OL.busy('壓縮成 ' + fmt.value.toUpperCase() + '…');
              const outs = await Z7.create(files, { fmt: fmt.value, level: 3, password, encryptNames: !!password, name: g.name.replace(/(\.part\d+)?\.(tar\.\w+|\w+)(\.\d{3})?$/i, '') });
              b2.close();
              await OL.saveArchives(outs);
            } catch (e) { busy.close(); UI.toast(g.name + '：' + errMsg(e), 'err'); }
          }
        } }, '選擇壓縮檔並轉換'))));
    },
  });

  // ====================================================================== 特殊壓縮（照片）
  const S = { rows: [] };
  App.register('special', {
    render(main) {
      bindDrop();
      this.main = main;
      this.draw();
    },
    onFiles(files) { this.add(files.filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|bmp|gif)$/i.test(f.name))); this.draw(); },
    add(files) { for (const f of files) S.rows.push({ f, status: 'wait', msg: '', out: null }); },
    draw() {
      const main = this.main;
      main.innerHTML = '';
      const pref = OL.LS.get('imgpref', { fmt: 'jpeg', q: 80, max: 2560 });
      const fmt = h('select', {}, [['jpeg', 'JPEG（照片最通用）'], ['webp', 'WebP（最小）'], ['png', 'PNG（無損，適合截圖）'], ['keep', '維持原格式']].map(([k, t]) => h('option', { value: k, selected: pref.fmt === k }, t)));
      const q = h('input', { type: 'number', min: 30, max: 100, value: pref.q, style: { width: '80px' } });
      const max = h('input', { type: 'number', min: 320, max: 10000, value: pref.max, style: { width: '100px' } });
      const presets = h('div', { class: 'row-flex' }, [['📧 寄信', 'jpeg', 70, 1600], ['🖼 一般', 'jpeg', 80, 2560], ['🌐 網頁', 'webp', 75, 1920], ['🗂 存檔高品質', 'jpeg', 90, 4096]].map(([t, a, b, c]) => h('button', { class: 'chip', onclick: () => { fmt.value = a; q.value = b; max.value = c; } }, t)));
      const done = S.rows.filter((r) => r.status === 'done');
      const saved = done.reduce((a, r) => a + (r.f.size - r.out.size), 0);
      main.append(card('🎞️ 特殊壓縮：批次縮小照片',
        h('p', { class: 'hint' }, '照片太大寄不出去？一次縮小很多張。會去掉照片裡的拍攝資訊（GPS 位置等）。失敗的照片會顯示原因，可以單獨重試。'),
        presets,
        h('div', { class: 'form grid2 wf' }, h('label', {}, '輸出格式', fmt), h('label', {}, '品質（30～100）', q), h('label', {}, '最長邊（像素）', max)),
        h('div', { class: 'row-flex' }, h('button', { onclick: async () => { const f = await OL.pick('image', true); if (f.length) { this.add(f); this.draw(); } } }, '➕ 加入照片'),
          S.rows.length ? h('button', { onclick: () => { S.rows = []; this.draw(); } }, '清空') : null,
          h('button', { class: 'primary', id: 'btnSpecial', disabled: !S.rows.some((r) => r.status !== 'done'), onclick: async () => { OL.LS.set('imgpref', { fmt: fmt.value, q: Number(q.value), max: Number(max.value) }); await this.run(S.rows.filter((r) => r.status !== 'done'), { fmt: fmt.value, q: Number(q.value) / 100, max: Number(max.value) }); } }, '▶ 開始壓縮'),
          done.length ? h('button', { onclick: () => OL.deliver(done.map((r) => ({ path: r.out.name, data: r.out.data })), '縮小後的照片') }, '💾 儲存全部（' + done.length + '）') : null,
          S.rows.some((r) => r.status === 'fail') ? h('button', { onclick: () => this.run(S.rows.filter((r) => r.status === 'fail'), { fmt: fmt.value, q: Number(q.value) / 100, max: Number(max.value) }) }, '🔁 重試全部失敗的') : null),
        done.length ? h('p', {}, '已完成 ' + done.length + ' 張，共省下 ' + F.size(Math.max(0, saved))) : null,
        S.rows.length ? h('div', { class: 'tbl-wrap' }, h('table', { class: 'pend' }, h('tr', {}, h('th', {}, '照片'), h('th', {}, '原本'), h('th', {}, '壓縮後'), h('th', {}, '狀態'), h('th', {})),
          S.rows.map((r) => h('tr', { class: r.status === 'fail' ? 'bad' : r.status === 'done' ? 'ok' : '' }, h('td', {}, r.f.name, r.msg ? h('div', { class: 'small ' + (r.status === 'fail' ? 'err-msg' : 'muted') }, r.msg) : null), h('td', { class: 'small' }, F.size(r.f.size)), h('td', { class: 'small' }, r.out ? F.size(r.out.size) : ''),
            h('td', {}, { wait: '待處理', run: '處理中', done: '✅ 完成', fail: '❌ 失敗' }[r.status]),
            h('td', {}, r.status === 'fail' ? h('button', { onclick: () => this.run([r], { fmt: fmt.value, q: Number(q.value) / 100, max: Number(max.value) }) }, '單獨重試') : r.out ? h('button', { onclick: () => OL.deliver([{ path: r.out.name, data: r.out.data }]) }, '💾') : null))))) : null),
        card('🎬 影片與 PDF 壓縮', h('p', {}, '影片（FFmpeg）與 PDF 壓縮需要電腦版。'), h('button', { onclick: () => P.openUrl(DL) }, '⬇ 下載電腦版')));
    },
    async run(rows, o) {
      for (const r of rows) {
        r.status = 'run'; r.msg = ''; this.draw();
        try {
          const bmp = await createImageBitmap(r.f).catch(() => { throw new Error('讀不到這張照片（格式不支援或檔案損壞，例如 HEIC 請先轉成 JPEG）'); });
          const scale = Math.min(1, o.max / Math.max(bmp.width, bmp.height));
          const w = Math.max(1, Math.round(bmp.width * scale)), hh = Math.max(1, Math.round(bmp.height * scale));
          const cv = document.createElement('canvas'); cv.width = w; cv.height = hh;
          const ctx = cv.getContext('2d');
          let type = o.fmt === 'keep' ? (r.f.type || 'image/jpeg') : 'image/' + o.fmt;
          if (!/^image\/(jpeg|png|webp)$/.test(type)) type = 'image/jpeg';
          if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, hh); }
          ctx.drawImage(bmp, 0, 0, w, hh);
          const blob = await new Promise((res) => cv.toBlob(res, type, o.q));
          if (!blob) throw new Error('這個瀏覽器不支援輸出 ' + type.split('/')[1].toUpperCase() + '，請改選 JPEG');
          const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[type];
          const data = new Uint8Array(await blob.arrayBuffer());
          const name = r.f.name.replace(/\.[^.]+$/, '') + '.' + ext;
          if (data.length >= r.f.size && o.fmt !== 'keep' && type === r.f.type) { r.out = { name: r.f.name, data: new Uint8Array(await r.f.arrayBuffer()), size: r.f.size }; r.msg = '原本就很小，保留原檔'; }
          else { r.out = { name, data, size: data.length }; r.msg = bmp.width + '×' + bmp.height + ' → ' + w + '×' + hh; }
          r.status = 'done';
          OL.stat('saved', Math.max(0, r.f.size - r.out.size));
        } catch (e) { r.status = 'fail'; r.msg = errMsg(e); }
        this.draw();
      }
    },
  });

  // ====================================================================== 工作流程（電腦版）
  App.register('workflow', {
    render(main) {
      main.append(card('⚡ 工作流程', h('p', {}, '工作流程可以把「篩選 → 解壓縮 → 掃毒 → 壓縮 → 轉換 → 搬移」串成一條，指定資料夾有新檔案或到了設定的時間就自動執行，並逐步顯示結果。'),
        h('p', {}, '因為要監看電腦上的資料夾、在背景排程執行，這個功能只有電腦版。'),
        h('div', { class: 'steps-mini' }, ['📥 收件匣有新檔案', '🔍 篩選', '📤 解壓縮', '🛡️ 掃毒', '🗜️ 壓成 7Z', '📁 放到整理後'].map((t, i) => h('span', { class: 'step' }, h('span', { class: 'step-n' }, i + 1), t)))),
      desktopOnly('工作流程'));
    },
  });

  // ====================================================================== 防毒中心
  App.register('antivirus', {
    render(main) {
      bindDrop();
      this.main = main;
      const out = h('div');
      this.out = out;
      main.append(card('🛡️ 防毒中心',
        h('p', {}, '線上版用「內建規則」檢查：EICAR 防毒測試碼、偽裝副檔名（照片.jpg.exe）、檔名反轉字元、隱藏副檔名、含巨集的 Office 檔、偽裝成文件的 Windows 程式。解壓縮後、壓縮前都會自動檢查。'),
        h('p', { class: 'hint small' }, '電腦版另外有 Microsoft Defender（每天更新病毒碼）與 KicomAV 開源防毒引擎，可以查出真正的病毒與木馬。'),
        h('div', { class: 'row-flex' },
          h('button', { class: 'primary', onclick: async () => { const f = await OL.pick('any', true); if (f.length) this.scanFiles(f); } }, '🔍 選擇檔案檢查'),
          h('button', { onclick: async () => { const f = await OL.pick('any', true); if (f.length) this.scanArchives(f); } }, '📦 檢查壓縮檔裡面'),
          h('button', { onclick: () => this.eicar() }, '🧪 用 EICAR 測試碼試試看')),
        out),
      this.logCard());
    },
    onFiles(files) { this.scanFiles(files); },
    show(sc, target) {
      this.out.innerHTML = '';
      this.out.append(h('div', { class: 'scan-res ' + sc.status },
        h('h3', {}, sc.status === 'clean' ? '✅ 沒有發現問題' : sc.status === 'infected' ? '⛔ 發現 ' + sc.threats.length + ' 個威脅' : '⚠️ 發現 ' + sc.warnings.length + ' 個可疑'),
        h('p', { class: 'small muted' }, target + '・' + sc.files + ' 個檔案'),
        h('ul', {}, sc.threats.map((t) => h('li', { class: 'bad' }, '⛔ ' + t.file + '：' + t.name)), sc.warnings.map((t) => h('li', {}, '⚠️ ' + t.file + '：' + t.name)))));
    },
    async scanFiles(files) {
      const busy = OL.busy('檢查中…');
      const data = [];
      for (const f of files) data.push({ path: f.webkitRelativePath || f.name, data: await Z7.bytes(f) });
      const sc = OL.scan(data);
      OL.scanLog('手動檢查', files.length === 1 ? files[0].name : files.length + ' 個檔案', sc);
      busy.close();
      this.show(sc, files.length === 1 ? files[0].name : files.length + ' 個檔案');
      this.refreshLog();
    },
    async scanArchives(files) {
      for (const g of Z7.group(files)) {
        const busy = OL.busy('解開 ' + g.name + '…');
        try {
          let o = await Z7.open(g, OL.vault.candidates());
          if (o.needPassword) { busy.close(); const a = await OL.askPassword(g.name); if (!a) continue; o = await Z7.open(g, [a.password]); if (o.needPassword) { UI.toast('密碼不對', 'err'); continue; } }
          const r = await Z7.smartExtract(g, o.password, null, { legacy: o.legacy });
          const sc = OL.scan(r.files.filter((x) => !x.dir));
          OL.scanLog('手動檢查', g.name, sc);
          busy.close();
          this.show(sc, g.name);
        } catch (e) { busy.close(); UI.toast(g.name + '：' + errMsg(e), 'err'); }
      }
      this.refreshLog();
    },
    eicar() {
      const sig = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
      const sc = OL.scan([{ path: 'eicar測試.com', data: new TextEncoder().encode(sig) }, { path: '假照片.jpg.exe', data: new Uint8Array([0x4d, 0x5a, 0, 0]) }]);
      OL.scanLog('測試', 'EICAR 測試碼（只在記憶體，沒有存檔）', sc);
      this.show(sc, 'EICAR 測試碼與偽裝檔名範例（只在記憶體裡檢查，不會存成檔案）');
      this.refreshLog();
    },
    logCard() {
      this.logBox = h('div');
      this.refreshLog();
      return card('📜 檢查紀錄', h('div', { class: 'row-flex' }, h('span', { class: 'grow' }), h('button', { onclick: () => { OL.LS.set('scanlog', []); this.refreshLog(); } }, '清除紀錄')), this.logBox);
    },
    refreshLog() {
      if (!this.logBox) return;
      const log = OL.LS.get('scanlog', []);
      this.logBox.innerHTML = '';
      this.logBox.append(log.length ? h('div', { class: 'tbl-wrap' }, h('table', { class: 'pend' }, h('tr', {}, h('th', {}, '時間'), h('th', {}, '時機'), h('th', {}, '對象'), h('th', {}, '結果')),
        log.slice(0, 100).map((x) => h('tr', { class: x.status === 'infected' ? 'bad' : '' }, h('td', { class: 'small' }, new Date(x.time).toLocaleString('zh-TW', { hour12: false })), h('td', {}, x.phase), h('td', {}, x.target),
          h('td', {}, x.status === 'clean' ? '✅ 乾淨' : (x.threats ? '⛔ ' + x.threats + ' 威脅 ' : '') + (x.warnings ? '⚠️ ' + x.warnings + ' 可疑' : ''), x.detail && x.detail.length ? h('div', { class: 'small muted' }, x.detail.slice(0, 2).map((d) => d.file + '：' + d.name).join('；')) : null))))) : h('p', { class: 'muted' }, '還沒有紀錄。'));
    },
  });

  // ====================================================================== 密碼庫
  const V = { q: '', cat: '全部' };
  App.register('vault', {
    render(main) { this.main = main; this.draw(); },
    draw() {
      const main = this.main;
      main.innerHTML = '';
      const list = OL.vault.list();
      const cats = ['全部', '⭐ 最愛'].concat([...new Set(list.map((v) => v.category || '未分類'))]);
      const shown = list.filter((v) => (V.cat === '全部' || (V.cat === '⭐ 最愛' ? v.fav : (v.category || '未分類') === V.cat)) && (!V.q || (v.note + ' ' + v.category).toLowerCase().includes(V.q.toLowerCase())));
      main.append(card('🔑 密碼庫',
        h('p', { class: 'hint' }, '解壓縮有密碼的壓縮檔時，會先自動試這裡的密碼（最愛 → 最常用 → 最近）。輸入正確的新密碼會自動收錄。密碼只存在這台裝置的瀏覽器裡。'),
        h('div', { class: 'row-flex' },
          h('input', { type: 'search', placeholder: '🔍 搜尋說明或分類', value: V.q, oninput: (e) => { V.q = e.target.value; clearTimeout(this.t); this.t = setTimeout(() => this.draw(), 300); } }),
          h('button', { class: 'primary', onclick: () => this.edit(null) }, '➕ 新增密碼'),
          h('button', { onclick: () => this.gen() }, '🎲 產生強密碼'),
          h('button', { onclick: () => this.exportV() }, '📤 加密匯出'),
          h('button', { onclick: () => this.importV() }, '📥 匯入')),
        h('div', { class: 'row-flex' }, cats.map((c) => h('button', { class: 'chip' + (V.cat === c ? ' on' : ''), onclick: () => { V.cat = c; this.draw(); } }, c))),
        h('div', { class: 'tbl-wrap' }, h('table', { class: 'pend' }, h('tr', {}, h('th', {}), h('th', {}, '說明'), h('th', {}, '密碼'), h('th', {}, '強度'), h('th', {}, '分類'), h('th', {}, '使用'), h('th', {})),
          shown.map((v) => {
            const pwCell = h('code', {}, '••••••••');
            const s = strength(v.password);
            return h('tr', {},
              h('td', {}, h('span', { class: 'star' + (v.fav ? ' on' : ''), title: '最愛', onclick: () => { v.fav = !v.fav; OL.vault.save(list); this.draw(); } }, v.fav ? '⭐' : '☆')),
              h('td', {}, v.note || h('span', { class: 'muted' }, '（未命名）')),
              h('td', {}, pwCell, ' ', h('button', { onclick: () => { pwCell.textContent = pwCell.textContent.startsWith('•') ? v.password : '••••••••'; } }, '👁'), h('button', { onclick: () => navigator.clipboard && navigator.clipboard.writeText(v.password).then(() => UI.toast('已複製密碼', 'ok')) }, '📋')),
              h('td', {}, h('span', { class: 'strength-pill', style: { background: s.color } }, s.text)),
              h('td', { class: 'small' }, v.category || '未分類'),
              h('td', { class: 'small' }, (v.uses || 0) + ' 次', v.last ? h('div', { class: 'muted' }, new Date(v.last).toLocaleDateString('zh-TW')) : null),
              h('td', {}, h('button', { onclick: () => this.edit(v) }, '✏️'), h('button', { class: 'danger', onclick: async () => { if (await UI.confirm('刪除這個密碼？', '刪除')) { OL.vault.save(list.filter((x) => x !== v)); this.draw(); } } }, '🗑')));
          }))),
        shown.length ? null : h('p', { class: 'muted' }, '沒有符合的密碼。')));
    },
    edit(v) {
      const list = OL.vault.list();
      const cur = v ? list.find((x) => x.id === v.id) : null;
      const pw = h('input', { type: 'text', value: cur ? cur.password : '', placeholder: '密碼', autocomplete: 'off' });
      const note = h('input', { value: cur ? cur.note : '', placeholder: '說明（例如：客戶 A 的資料）' });
      const cat = h('input', { value: cur ? cur.category : '常用', placeholder: '分類', list: 'zcCats' });
      const dl = h('datalist', { id: 'zcCats' }, [...new Set(list.map((x) => x.category))].map((c) => h('option', { value: c })));
      UI.dialog({ title: cur ? '✏️ 修改密碼' : '➕ 新增密碼', width: '440px', body: h('div', { class: 'form' }, pw, note, cat, dl),
        buttons: [{ text: '取消' }, { text: '儲存', cls: 'primary', onclick: () => {
          if (!pw.value) { UI.toast('請輸入密碼', 'err'); return false; }
          if (cur) Object.assign(cur, { password: pw.value, note: note.value, category: cat.value || '未分類' });
          else list.unshift({ id: Date.now().toString(36), password: pw.value, note: note.value, category: cat.value || '未分類', fav: false, uses: 0, last: 0, created: Date.now() });
          OL.vault.save(list); this.draw();
        } }] });
    },
    gen() {
      const len = h('input', { type: 'number', min: 8, max: 64, value: 16, style: { width: '80px' } });
      const out = h('code', { class: 'pw-big' }, genPw(16));
      UI.dialog({ title: '🎲 產生強密碼', width: '460px', body: h('div', { class: 'form' }, h('label', {}, '長度 ', len, ' ', h('button', { onclick: () => { out.textContent = genPw(Number(len.value) || 16); } }, '重新產生')), out),
        buttons: [{ text: '關閉' }, { text: '📋 複製', onclick: () => { navigator.clipboard && navigator.clipboard.writeText(out.textContent); UI.toast('已複製', 'ok'); return false; } }, { text: '存進密碼庫', cls: 'primary', onclick: () => { OL.vault.add(out.textContent, '產生的密碼', '常用'); this.draw(); } }] });
    },
    async exportV() {
      const k = await UI.prompt('設定匯出檔的密碼（匯入時要輸入）：', '', '📤 加密匯出');
      if (!k) return;
      const blob = await encryptJson(OL.vault.list(), k);
      await P.saveBlob(blob, '密碼庫-' + new Date().toISOString().slice(0, 10) + '.zcpw-web');
      UI.toast('已匯出（AES-256 加密）', 'ok');
    },
    async importV() {
      const f = await OL.pick('any', false);
      if (!f.length) return;
      const k = await UI.prompt('匯出時設定的密碼：', '', '📥 匯入');
      if (k == null) return;
      try {
        const items = await decryptJson(await f[0].arrayBuffer(), k);
        const list = OL.vault.list();
        let n = 0;
        for (const it of items) if (it.password && !list.some((x) => x.password === it.password)) { list.push(Object.assign({ id: Date.now().toString(36) + n }, it)); n++; }
        OL.vault.save(list);
        UI.toast('匯入 ' + n + ' 個新密碼', 'ok');
        this.draw();
      } catch (e) { UI.toast('匯入失敗：密碼不對或檔案損壞', 'err'); }
    },
  });
  async function keyFrom(pass, salt) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 200000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function encryptJson(obj, pass) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(pass, salt), new TextEncoder().encode(JSON.stringify(obj)));
    return new Blob([new TextEncoder().encode('ZCPW1'), salt, iv, new Uint8Array(ct)]);
  }
  async function decryptJson(buf, pass) {
    const u = new Uint8Array(buf);
    if (new TextDecoder().decode(u.subarray(0, 5)) !== 'ZCPW1') throw new Error('格式不對');
    const salt = u.subarray(5, 21), iv = u.subarray(21, 33);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await keyFrom(pass, salt), u.subarray(33));
    return JSON.parse(new TextDecoder().decode(pt));
  }
})(window);
