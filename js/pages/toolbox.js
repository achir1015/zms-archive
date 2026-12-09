/* 工具箱：檔案校驗、資料對比、跨包搜尋、修復取回、格式轉換、雙欄檔案管理。每個功能各有獨立入口。 */
(function (global) {
  'use strict';
  const { h } = UI;
  const P = Platform;
  const TOOLS = [
    ['hash', '#️⃣ 檔案校驗', '計算 CRC32／MD5／SHA-1／SHA-256，存成校驗清單，或用清單驗證檔案有沒有被改過'],
    ['compare', '⚖️ 資料對比', '比較兩個壓縮檔或資料夾：哪些一樣、哪些不同、哪些只有一邊有'],
    ['search', '🔍 跨包搜尋', '在資料夾裡所有壓縮檔中找檔名（也可找文字內容），有密碼的會自動試密碼庫'],
    ['repair', '🛠️ 修復取回', '壓縮檔損壞、解到一半出錯：檢查並救回 CRC 正確的完整檔案'],
    ['convert', '🔄 格式轉換', 'RAR／舊格式轉成 ZIP 或 7Z，可沿用密碼或設新密碼'],
    ['files', '🗂️ 雙欄檔案管理', '左右兩欄瀏覽電腦資料夾，直接選壓縮檔解壓縮或選檔案壓縮'],
  ];
  const st = { tool: 'hash', hash: { paths: [], rows: [], algos: ['crc32', 'md5', 'sha256'] }, cmp: { left: '', right: '', strip: false, res: null, only: '' }, srch: { roots: [], pattern: '', content: false, res: null }, panes: ['', ''] };

  const page = {
    async render(main, arg) {
      if (typeof arg === 'string') arg = { tool: arg };
      if (arg && arg.tool) st.tool = arg.tool;
      if (arg && arg.paths && st.tool === 'hash') { st.hash.paths = arg.paths.slice(); st.hash.rows = []; }
      const nav = h('div', { class: 'quick-grid tools' });
      TOOLS.forEach(([k, t, d]) => nav.append(h('button', { class: 'qbtn' + (st.tool === k ? ' on' : ''), onclick: () => { st.tool = k; App.go('toolbox'); } }, h('div', {}, h('b', {}, t), h('small', {}, d)))));
      const body = h('div', { class: 'card' });
      main.append(h('div', { class: 'card' }, h('h2', {}, '🧰 工具箱'), nav), body);
      ({ hash: hashTool, compare: cmpTool, search: searchTool, repair: repairTool, convert: convertTool, files: filesTool })[st.tool](body, arg || {});
    },
    onDrop(paths) {
      if (st.tool === 'hash') { paths.forEach((p) => st.hash.paths.includes(p) || st.hash.paths.push(p)); App.go('toolbox'); return true; }
      if (st.tool === 'compare') { if (!st.cmp.left) st.cmp.left = paths[0]; else st.cmp.right = paths[0]; if (paths[1]) st.cmp.right = paths[1]; App.go('toolbox'); return true; }
      if (st.tool === 'search') { paths.forEach((p) => st.srch.roots.includes(p) || st.srch.roots.push(p)); App.go('toolbox'); return true; }
      if (st.tool === 'repair' || st.tool === 'convert') { App.go('toolbox', { tool: st.tool, src: paths[0] }); return true; }
      return false;
    },
  };

  // ------------------------------------------------------------------ 校驗
  function hashTool(el) {
    const s = st.hash;
    const repaint = () => App.go('toolbox');
    const ALG = [['crc32', 'CRC32'], ['md5', 'MD5'], ['sha1', 'SHA-1'], ['sha256', 'SHA-256'], ['sha512', 'SHA-512']];
    el.append(h('h2', {}, '#️⃣ 檔案校驗'),
      App.pickRow((r) => { r.forEach((p) => s.paths.includes(p) || s.paths.push(p)); repaint(); }),
      h('div', { class: 'srclist' }, s.paths.length ? s.paths.map((p, i) => h('div', { class: 'srcitem' }, F.icon(p), h('span', { class: 'grow' }, p), h('button', { class: 'small', onclick: () => { s.paths.splice(i, 1); repaint(); } }, '✕'))) : h('div', { class: 'empty' }, '選擇或拖進要計算校驗碼的檔案（資料夾會計算裡面每個檔案）')),
      h('div', { class: 'row-flex' }, '演算法：', ALG.map(([k, t]) => h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: s.algos.includes(k), onchange: (e) => { if (e.target.checked) s.algos.push(k); else s.algos = s.algos.filter((x) => x !== k); } }), ' ' + t)),
        h('span', { class: 'grow' }),
        h('button', { onclick: verify }, '✅ 用校驗清單驗證…'),
        h('button', { class: 'primary', disabled: !s.paths.length, onclick: async () => {
          UI.toast('計算中…', '');
          try { s.rows = await P.api('hash', { paths: s.paths, algos: s.algos }); repaint(); } catch (e) { UI.toast(e.message, 'err'); }
        } }, '開始計算')));
    if (s.rows.length) {
      const algos = s.algos.filter((a) => s.rows.some((r) => r[a]));
      const tb = h('table', { class: 'grid' }, h('tr', {}, h('th', {}, '檔案'), h('th', {}, '大小'), algos.map((a) => h('th', {}, a.toUpperCase()))));
      s.rows.forEach((r) => tb.append(h('tr', {}, h('td', { title: r.path }, F.base(r.path)), h('td', { class: 'num' }, r.error ? '' : F.size(r.size)),
        r.error ? h('td', { colspan: algos.length, class: 'err-msg' }, r.error) : algos.map((a) => h('td', { class: 'hash', title: '點一下複製', onclick: () => Jobs.copy(r[a]) }, r[a] || '')))));
      el.append(h('div', { class: 'tbl-wrap', style: { marginTop: '10px' } }, tb),
        h('div', { class: 'row-flex', style: { marginTop: '8px' } }, h('span', { class: 'hint small grow' }, '點一下校驗碼就能複製。'),
          algos.map((a) => h('button', { onclick: async () => { try { const r = await P.api('hash_save', { rows: s.rows.filter((x) => !x.error), algo: a }); UI.toast('已存成 ' + F.base(r.path), 'ok'); } catch (e) { UI.toast(e.message, 'err'); } } }, '💾 存成 .' + a + ' 清單'))));
    }
    async function verify() {
      const r = await P.pickFiles('checksum', false);
      if (!r.length) return;
      try {
        const rows = await P.api('hash_verify', { path: r[0] });
        const ok = rows.filter((x) => x.ok).length;
        const tb = h('table', { class: 'grid' }, h('tr', {}, h('th', {}, '檔案'), h('th', {}, '結果'), h('th', {}, '說明')));
        rows.forEach((x) => tb.append(h('tr', { class: x.ok ? 'ok' : 'bad' }, h('td', {}, x.file), h('td', {}, x.ok ? '✅ 相符' : '❌ 不符'), h('td', { class: 'small' }, x.error || (x.ok ? '' : '應為 ' + x.expect + '，實際 ' + x.actual)))));
        UI.dialog({ title: '校驗結果：' + ok + '／' + rows.length + ' 相符', width: '820px', body: h('div', { class: 'tbl-wrap', style: { maxHeight: '60vh' } }, tb), buttons: [{ text: '關閉', cls: 'primary' }] });
      } catch (e) { UI.toast(e.message, 'err'); }
    }
  }

  // ------------------------------------------------------------------ 對比
  function cmpTool(el) {
    const s = st.cmp;
    const side = (k, label) => {
      const inp = h('input', { value: s[k], placeholder: '壓縮檔或資料夾', oninput: (e) => { s[k] = e.target.value; } });
      return h('label', {}, label, h('div', { class: 'row-flex' }, inp,
        h('button', { class: 'small', onclick: async () => { const r = await P.pickFiles('archive', false); if (r.length) { s[k] = r[0]; inp.value = r[0]; } } }, '壓縮檔'),
        h('button', { class: 'small', onclick: async () => { const r = await P.pickFolder(); if (r) { s[k] = r; inp.value = r; } } }, '資料夾')));
    };
    el.append(h('h2', {}, '⚖️ 資料對比'), h('div', { class: 'form grid2' }, side('left', '左邊（A）'), side('right', '右邊（B）')),
      h('div', { class: 'row-flex' }, h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: s.strip, onchange: (e) => { s.strip = e.target.checked; } }), ' 忽略最上層資料夾名稱（例如「專案v1/」對「專案v2/」）'),
        h('span', { class: 'grow' }), h('button', { onclick: () => { [s.left, s.right] = [s.right, s.left]; App.go('toolbox'); } }, '⇄ 左右交換'),
        h('button', { class: 'primary', onclick: async () => {
          if (!s.left || !s.right) { UI.toast('請選擇左右兩邊', 'err'); return; }
          UI.toast('比對中…', '');
          try { s.res = await P.api('compare', { left: s.left, right: s.right, strip_top: s.strip }); s.only = ''; App.go('toolbox'); } catch (e) { UI.toast(e.message, 'err'); }
        } }, '開始比對')));
    if (!s.res) return;
    const sm = s.res.summary;
    const LBL = { same: ['✅ 相同', 'same'], same_size: ['≈ 大小相同', 'same'], diff: ['✏️ 不同', 'diff'], only_left: ['◀ 只有 A', 'left'], only_right: ['▶ 只有 B', 'right'] };
    el.append(h('div', { class: 'row-flex', style: { margin: '10px 0' } }, h('button', { class: 'small chip' + (!s.only ? ' on' : ''), onclick: () => { s.only = ''; App.go('toolbox'); } }, '全部 ' + s.res.rows.length),
      Object.keys(LBL).map((k) => h('button', { class: 'small chip' + (s.only === k ? ' on' : ''), onclick: () => { s.only = k; App.go('toolbox'); } }, LBL[k][0] + ' ' + (sm[k] || 0)))));
    const tb = h('table', { class: 'grid cmp' }, h('tr', {}, h('th', {}, '檔案'), h('th', {}, '狀態'), h('th', {}, 'A 大小'), h('th', {}, 'B 大小')));
    s.res.rows.filter((r) => !s.only || r.state === s.only).slice(0, 3000).forEach((r) => tb.append(h('tr', { class: 'c-' + LBL[r.state][1] }, h('td', {}, r.name), h('td', {}, LBL[r.state][0]), h('td', { class: 'num' }, r.left == null ? '—' : F.size(r.left)), h('td', { class: 'num' }, r.right == null ? '—' : F.size(r.right)))));
    el.append(h('div', { class: 'tbl-wrap', style: { maxHeight: '60vh' } }, tb),
      h('div', { class: 'row-flex', style: { marginTop: '8px' } }, h('span', { class: 'grow' }), h('button', { onclick: () => exportCsv('資料對比.csv', ['檔案', '狀態', 'A 大小', 'B 大小'], s.res.rows.map((r) => [r.name, LBL[r.state][0], r.left ?? '', r.right ?? ''])) }, '匯出 CSV')));
  }

  async function exportCsv(name, head, rows) {
    const esc = (v) => '"' + String(v).replace(/"/g, '""') + '"';
    const text = [head].concat(rows).map((r) => r.map(esc).join(',')).join('\r\n');
    try { const r = await P.api('save_file', { name, text }); UI.toast('已存到 ' + r.path, 'ok'); } catch (e) { UI.toast(e.message, 'err'); }
  }

  // ------------------------------------------------------------------ 跨包搜尋
  function searchTool(el) {
    const s = st.srch;
    const pat = h('input', { value: s.pattern, placeholder: '檔名關鍵字或萬用字元，例如 報價*.xlsx、*.pdf、合約', oninput: (e) => { s.pattern = e.target.value; } });
    const go = async () => {
      if (!s.roots.length) { UI.toast('請先選擇要搜尋的資料夾或壓縮檔', 'err'); return; }
      UI.toast('搜尋中…（壓縮檔很多時需要一點時間）', '');
      try { s.res = await P.api('search', { roots: s.roots, pattern: s.pattern, content: s.content }); App.go('toolbox'); } catch (e) { UI.toast(e.message, 'err'); }
    };
    pat.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    el.append(h('h2', {}, '🔍 跨包搜尋'),
      App.pickRow((r) => { r.forEach((p) => s.roots.includes(p) || s.roots.push(p)); App.go('toolbox'); }, { kind: 'archive', fileText: '➕ 選擇壓縮檔', folderText: '📁 選擇資料夾（含子資料夾）' }),
      h('div', { class: 'srclist' }, s.roots.length ? s.roots.map((p, i) => h('div', { class: 'srcitem' }, F.icon(p), h('span', { class: 'grow' }, p), h('button', { class: 'small', onclick: () => { s.roots.splice(i, 1); App.go('toolbox'); } }, '✕'))) : h('div', { class: 'empty' }, '選擇要找的範圍')),
      h('div', { class: 'row-flex' }, pat, h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: s.content, onchange: (e) => { s.content = e.target.checked; } }), ' 也搜尋文字檔內容'), h('button', { class: 'primary', onclick: go }, '搜尋')));
    if (!s.res) return;
    const tb = h('table', { class: 'grid' }, h('tr', {}, h('th', {}, '壓縮檔'), h('th', {}, '包內檔案'), h('th', {}, '大小'), h('th', {}, '找到'), h('th', {}, '')));
    s.res.hits.slice(0, 2000).forEach((x) => tb.append(h('tr', {}, h('td', { title: x.archive }, F.base(x.archive)), h('td', {}, x.name), h('td', { class: 'num' }, F.size(x.size)), h('td', { class: 'small' }, x.where === 'content' ? '內容' : '檔名'),
      h('td', {}, h('button', { class: 'small', onclick: () => App.go('browse', { path: x.archive }) }, '打開'),
        h('button', { class: 'small', onclick: async () => { const d = await P.pickFolder(F.dir(x.archive)); if (!d) return; await P.api('job_submit', { kind: 'extract', spec: { src: x.archive, members: [x.name], mode: 'custom', dest: d } }); UI.toast('已加入任務中心', 'ok'); } }, '提取')))));
    el.append(h('p', { class: 'muted' }, '搜尋了 ' + s.res.archives + ' 個壓縮檔，找到 ' + s.res.hits.length + ' 個符合的檔案'),
      s.res.hits.length ? h('div', { class: 'tbl-wrap', style: { maxHeight: '55vh' } }, tb) : null,
      s.res.errors.length ? h('details', {}, h('summary', {}, '⚠️ ' + s.res.errors.length + ' 個壓縮檔無法搜尋'), h('ul', {}, s.res.errors.map((x) => h('li', {}, F.base(x.archive) + '：' + x.error)))) : null);
  }

  // ------------------------------------------------------------------ 修復、轉換
  function srcPicker(el, arg, title, hint, build) {
    let src = arg.src || '';
    const inp = h('input', { value: src, placeholder: '選擇壓縮檔', oninput: (e) => { src = e.target.value; } });
    el.append(h('h2', {}, title), h('p', { class: 'hint' }, hint),
      h('div', { class: 'row-flex' }, inp, h('button', { onclick: async () => { const r = await P.pickFiles('archive', false); if (r.length) { src = r[0]; inp.value = src; } } }, '選擇壓縮檔')));
    build(() => src);
  }
  function repairTool(el, arg) {
    srcPicker(el, arg, '🛠️ 修復取回', '先測試，確定損壞再修復。修復會把 CRC 正確的完整檔案救到「原檔名_修復取回」資料夾，壞掉的檔案會列出原因。支援 ZIP 本機標頭掃描；其他格式會盡量解出可讀的部分。', (getSrc) => {
      const pw = h('input', { type: 'password', placeholder: '密碼（如果有，空白＝試密碼庫）' });
      el.append(h('div', { class: 'row-flex', style: { marginTop: '10px' } }, pw, h('span', { class: 'grow' }),
        h('button', { onclick: () => go('test') }, '🩺 先測試'),
        h('button', { class: 'primary', onclick: () => go('repair') }, '🛠️ 修復取回')));
      async function go(kind) {
        if (!getSrc()) { UI.toast('請選擇壓縮檔', 'err'); return; }
        await P.api('job_submit', { kind, spec: { src: getSrc(), password: pw.value || undefined } });
        UI.toast('已加入任務中心', 'ok'); App.go('tasks');
      }
    });
  }
  function convertTool(el, arg) {
    srcPicker(el, arg, '🔄 格式轉換', '解開到暫存資料夾、掃毒，再壓成新格式。原本的檔案保留不動（除非勾選刪除）。', (getSrc) => {
      const fmts = ((App.engines || {}).formats || []).filter((f) => f.create);
      const fmt = h('select', {}, fmts.map((f) => h('option', { value: f.id }, f.name + '　' + f.desc)));
      fmt.value = '7z';
      const pw = h('input', { type: 'password', placeholder: '原本的密碼（空白＝試密碼庫）' });
      const npw = h('input', { type: 'text', placeholder: '新密碼（空白＝不加密）' });
      const keep = h('input', { type: 'checkbox' });
      const del = h('input', { type: 'checkbox' });
      const lv = h('select', {}, Object.entries((App.engines || {}).levels || {}).map(([k, t]) => h('option', { value: k }, t)));
      lv.value = '5';
      el.append(h('div', { class: 'form grid2', style: { marginTop: '10px' } },
        h('label', {}, '轉成', fmt), h('label', {}, '壓縮等級', lv), h('label', {}, '原本的密碼', pw), h('label', {}, '新密碼', npw),
        h('label', { class: 'small' }, keep, ' 沿用原本的密碼'), h('label', { class: 'small' }, del, ' 轉換並測試成功後刪除原壓縮檔')),
        h('div', { class: 'row-flex' }, h('span', { class: 'grow' }), h('button', { class: 'primary', onclick: async () => {
          if (!getSrc()) { UI.toast('請選擇壓縮檔', 'err'); return; }
          await P.api('job_submit', { kind: 'convert', spec: { src: getSrc(), fmt: fmt.value, level: +lv.value, password: pw.value || undefined, new_password: npw.value || '', keep_password: keep.checked, delete_source: del.checked } });
          UI.toast('已加入任務中心', 'ok'); App.go('tasks');
        } }, '開始轉換')));
    });
  }

  // ------------------------------------------------------------------ 雙欄檔案管理
  function filesTool(el) {
    el.append(h('h2', {}, '🗂️ 雙欄檔案管理'), h('p', { class: 'hint small' }, '雙擊資料夾進入、雙擊壓縮檔打開瀏覽。勾選後用中間的按鈕：壓縮到另一欄、解壓縮到另一欄。'));
    const panes = [h('div', { class: 'pane' }), h('div', { class: 'pane' })];
    const sel = [new Set(), new Set()];
    const data = [null, null];
    const mid = h('div', { class: 'pane-mid' },
      h('button', { title: '把左邊所選壓縮到右邊', onclick: () => act(0, 'compress') }, '🗜️ ▶'),
      h('button', { title: '把左邊所選壓縮檔解到右邊', onclick: () => act(0, 'extract') }, '📤 ▶'),
      h('button', { title: '把右邊所選壓縮到左邊', onclick: () => act(1, 'compress') }, '◀ 🗜️'),
      h('button', { title: '把右邊所選壓縮檔解到左邊', onclick: () => act(1, 'extract') }, '◀ 📤'),
      h('button', { title: '掃毒（兩邊所選）', onclick: () => { const p = [...sel[0], ...sel[1]]; if (p.length) P.api('job_submit', { kind: 'scan', spec: { paths: p } }).then(() => UI.toast('已加入掃毒任務', 'ok')); } }, '🛡️'));
    el.append(h('div', { class: 'dual' }, panes[0], mid, panes[1]));
    async function load(i, path) {
      try { data[i] = await P.api('fs_list', { path }); st.panes[i] = data[i].path; sel[i].clear(); paint(i); } catch (e) { UI.toast(e.message, 'err'); }
    }
    function paint(i) {
      const d = data[i], el2 = panes[i];
      el2.innerHTML = '';
      const pathInp = h('input', { value: d.path, placeholder: '本機／磁碟機' });
      pathInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') load(i, pathInp.value); });
      el2.append(h('div', { class: 'row-flex' }, h('button', { class: 'small', disabled: !d.path, onclick: () => load(i, d.parent) }, '⬆️'), pathInp, h('button', { class: 'small', onclick: () => load(i, d.path) }, '↻')));
      const list = h('div', { class: 'pane-list' });
      d.items.forEach((x) => {
        const row = h('div', { class: 'pane-row' + (sel[i].has(x.path) ? ' sel' : '') },
          x.type === 'drive' ? h('span') : h('input', { type: 'checkbox', checked: sel[i].has(x.path), onclick: (e) => e.stopPropagation(), onchange: (e) => { e.target.checked ? sel[i].add(x.path) : sel[i].delete(x.path); paint(i); } }),
          h('span', {}, x.type === 'drive' ? '💽' : F.icon(x.name, x.type === 'dir')), h('span', { class: 'grow', title: x.path }, x.name),
          h('span', { class: 'muted small' }, x.type === 'file' || x.type === 'archive' ? F.size(x.size) : ''));
        row.ondblclick = () => { if (x.type === 'dir' || x.type === 'drive') load(i, x.path); else if (x.type === 'archive') App.go('browse', { path: x.path }); else P.reveal(x.path); };
        list.append(row);
      });
      if (!d.items.length) list.append(h('div', { class: 'empty' }, '空資料夾'));
      el2.append(list);
    }
    async function act(from, what) {
      const to = 1 - from;
      const items = Array.from(sel[from]);
      if (!items.length) { UI.toast('請先勾選項目', 'err'); return; }
      if (!data[to].path) { UI.toast('另一欄請先進入一個資料夾', 'err'); return; }
      let jobs;
      if (what === 'extract') {
        const arcs = items.filter((p) => (data[from].items.find((x) => x.path === p) || {}).type === 'archive');
        if (!arcs.length) { UI.toast('所選項目裡沒有壓縮檔', 'err'); return; }
        jobs = arcs.map((p) => ({ kind: 'extract', spec: { src: p, mode: 'custom_sub', dest: data[to].path } }));
      } else {
        const name = await UI.prompt('壓縮檔名稱（不含副檔名）', items.length === 1 ? F.base(items[0]).replace(/\.[^.]+$/, '') : '壓縮檔');
        if (!name) return;
        jobs = [{ kind: 'compress', spec: { sources: items, fmt: 'zip', level: 5, out: F.join(data[to].path, name) } }];
      }
      await P.api('job_submit', { jobs });
      UI.toast('已加入 ' + jobs.length + ' 個任務，完成後按 ↻ 重新整理', 'ok');
    }
    load(0, st.panes[0]); load(1, st.panes[1]);
  }

  App.register('toolbox', page);
})(window);
