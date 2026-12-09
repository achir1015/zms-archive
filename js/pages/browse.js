/* 壓縮包瀏覽：像資料夾一樣打開、搜尋、預覽文字與圖片、提取所選、複製到 Windows、ZIP／ZIPX 內容編輯。 */
(function (global) {
  'use strict';
  const { h } = UI;
  const P = Platform;
  const st = { path: '', info: null, cwd: '', q: '', sel: new Set(), encoding: 'auto', previewName: '', sortBy: 'name', sortDesc: false };
  let root = null;

  const page = {
    async render(main, arg) {
      root = main;
      if (arg && arg.path && arg.path !== st.path) { st.path = arg.path; st.info = null; st.cwd = ''; st.q = ''; st.sel.clear(); st.previewName = ''; st.encoding = 'auto'; }
      if (st.path && !st.info) await load();
      paint();
    },
    onDrop(paths) { if (paths.length === 1) { App.go('browse', { path: paths[0] }); return true; } return false; },
  };

  async function load(password) {
    try {
      st.info = await P.api('arc_info', { path: st.path, password, encoding: st.encoding });
    } catch (e) { st.info = { error: e.message, entries: [] }; }
    if (st.info.need_password) await askPassword();
  }

  async function askPassword(wrong) {
    const inp = h('input', { type: 'password', placeholder: '壓縮檔密碼' });
    const err = h('div', { class: 'err-msg' }, wrong ? '密碼不正確，請再試一次' : '');
    return new Promise((res) => {
      const go = async () => {
        try {
          const r = await P.api('arc_password', { path: st.path, password: inp.value });
          close(); UI.toast(r.saved ? '密碼正確，已收錄到密碼庫' : '密碼正確', 'ok');
          await load(); paint(); res(true);
        } catch (e) { err.textContent = e.message; }
      };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      const close = UI.dialog({ title: '🔒 這個壓縮檔有密碼', body: h('div', { class: 'form' }, h('p', {}, F.base(st.path)), h('p', { class: 'hint small' }, '密碼庫裡的密碼都試過了。輸入正確密碼後會自動收錄，下次就不用再輸入。'), inp, err),
        buttons: [{ text: '取消', onclick: () => res(false) }, { text: '打開', cls: 'primary', onclick: () => { go(); return false; } }] });
      setTimeout(() => inp.focus(), 60);
    });
  }

  function entries() { return (st.info && st.info.entries) || []; }

  /** 目前資料夾的內容（包含只出現在路徑中的隱含資料夾） */
  function listing() {
    const all = entries();
    if (st.q) {
      const q = st.q.toLowerCase();
      return all.filter((e) => !e.dir && e.name.toLowerCase().includes(q)).map((e) => Object.assign({ label: e.name }, e));
    }
    const pre = st.cwd ? st.cwd + '/' : '';
    const dirs = new Map(), files = [];
    for (const e of all) {
      if (!e.name.startsWith(pre) || e.name === st.cwd) continue;
      const rest = e.name.slice(pre.length);
      const i = rest.indexOf('/');
      if (i >= 0 || e.dir) {
        const dn = i >= 0 ? rest.slice(0, i) : rest;
        const d = dirs.get(dn) || { name: pre + dn, label: dn, dir: true, size: 0, packed: 0, count: 0, mtime: e.dir && i < 0 ? e.mtime : '' };
        if (!e.dir) { d.size += e.size || 0; d.packed += e.packed || 0; d.count++; }
        dirs.set(dn, d);
      } else files.push(Object.assign({ label: rest }, e));
    }
    const k = st.sortBy, s = st.sortDesc ? -1 : 1;
    const cmp = (a, b) => (k === 'name' ? a.label.localeCompare(b.label, 'zh-Hant') : ((a[k] || 0) > (b[k] || 0) ? 1 : (a[k] || 0) < (b[k] || 0) ? -1 : 0)) * s;
    return Array.from(dirs.values()).sort(cmp).concat(files.sort(cmp));
  }

  /** 把所選（可能含資料夾）展開成檔案名稱清單 */
  function selectedMembers() {
    const out = new Set();
    for (const n of st.sel) {
      let hit = false;
      for (const e of entries()) {
        if (e.name === n || e.name.startsWith(n + '/')) { out.add(e.name); hit = true; }
      }
      if (!hit) out.add(n);
    }
    return Array.from(out);
  }

  function paint() {
    const main = root;
    main.innerHTML = '';
    const top = h('div', { class: 'card' });
    main.append(top);
    top.append(h('div', { class: 'row-flex' },
      h('h2', { class: 'grow', style: { margin: 0 } }, '📂 壓縮包瀏覽', st.path ? h('span', { class: 'muted small' }, '　' + F.base(st.path)) : null),
      h('button', { onclick: async () => { const r = await P.pickFiles('archive', false); if (r.length) App.go('browse', { path: r[0] }); } }, '開啟壓縮檔'),
      st.path ? h('button', { onclick: () => P.reveal(st.path) }, '在檔案總管顯示') : null));
    if (!st.path) { top.append(h('div', { class: 'drop' }, h('div', { class: 'big-ic' }, '📂'), h('p', {}, '把壓縮檔拖進來，或按「開啟壓縮檔」。也可以在檔案總管對壓縮檔按右鍵 →「資料助秘：解壓縮 → 打開瀏覽」。'))); return; }
    const inf = st.info || {};
    if (inf.error && !inf.entries.length && !inf.need_password) { top.append(h('div', { class: 'card err' }, '⚠️ ' + inf.error, h('div', { class: 'acts' }, h('button', { onclick: () => submit([{ kind: 'test', spec: { src: st.path } }]) }, '🩺 測試'), h('button', { class: 'primary', onclick: () => submit([{ kind: 'repair', spec: { src: st.path } }]) }, '🛠️ 修復取回')))); return; }
    if (inf.need_password) { top.append(h('div', { class: 'empty' }, '🔒 需要密碼才能看到內容。', h('button', { class: 'primary', onclick: () => askPassword() }, '輸入密碼'))); return; }
    const isZip = ['zip', 'zipx'].includes((inf.fmt || '').replace('-sfx', ''));
    top.append(h('div', { class: 'muted small', style: { margin: '6px 0' } },
      [inf.fmt_name, inf.files + ' 個檔案', '原始 ' + F.size(inf.total), '壓縮後 ' + F.size(inf.size), inf.volumes > 1 ? inf.volumes + ' 個分卷' : '', inf.encrypted ? '🔒 有密碼' : '', inf.password_from ? '✅ ' + inf.password_from : '', '引擎：' + inf.engine].filter(Boolean).join('　'),
      inf.comment ? h('div', {}, '💬 註解：' + inf.comment) : null));
    // 工具列
    const n = st.sel.size;
    const enc = h('select', { title: '舊壓縮檔檔名亂碼時調整', onchange: async (e) => { st.encoding = e.target.value; await load(); paint(); } }, [['auto', '檔名編碼：自動'], ['cp950', '繁體 Big5'], ['gbk', '簡體 GBK'], ['shift_jis', '日文'], ['utf-8', 'UTF-8']].map(([v, t]) => h('option', { value: v }, t)));
    enc.value = st.encoding;
    const search = h('input', { type: 'search', placeholder: '🔍 搜尋包內檔名', value: st.q, style: { width: '220px' } });
    search.addEventListener('input', () => { st.q = search.value; paintList(); });
    top.append(h('div', { class: 'toolbar' },
      h('button', { class: 'primary', onclick: () => extract(false) }, n ? '📤 提取所選（' + n + '）' : '📤 全部解壓縮'),
      h('button', { disabled: !n, onclick: copyClip, title: '解到暫存資料夾並掃毒後放到剪貼簿，到檔案總管按 Ctrl+V' }, '📋 複製到 Windows'),
      h('button', { onclick: () => submit([{ kind: 'test', spec: { src: st.path } }]) }, '🩺 測試'),
      h('button', { onclick: () => submit([{ kind: 'scan', spec: { paths: [st.path] } }]) }, '🛡️ 掃毒'),
      h('button', { onclick: () => App.go('toolbox', { tool: 'hash', paths: [st.path] }) }, '#️⃣ 校驗'),
      isZip && P.can('ARC', 2) ? h('button', { onclick: (e) => editMenu(e.currentTarget) }, '✏️ 編輯 ZIP ▾') : null,
      h('span', { class: 'grow' }), search, enc));
    // 路徑
    const crumbs = h('div', { class: 'crumbs' }, h('a', { onclick: () => { st.cwd = ''; st.q = ''; paint(); } }, '🗜️ ' + F.base(st.path)));
    if (st.cwd) st.cwd.split('/').forEach((seg, i, arr) => crumbs.append(' › ', h('a', { onclick: () => { st.cwd = arr.slice(0, i + 1).join('/'); st.q = ''; paint(); } }, seg)));
    top.append(crumbs);
    const wrap = h('div', { class: 'browser' }, h('div', { class: 'flist', id: 'flist' }), h('div', { class: 'preview', id: 'pv' }, h('div', { class: 'empty' }, '點一下檔案就能預覽文字和圖片')));
    top.append(wrap);
    paintList();
    if (st.previewName) preview(st.previewName);
  }

  function paintList() {
    const el = document.getElementById('flist');
    if (!el) return;
    el.innerHTML = '';
    const rows = listing();
    const th = (k, t) => h('th', { class: 'sort', onclick: () => { if (st.sortBy === k) st.sortDesc = !st.sortDesc; else { st.sortBy = k; st.sortDesc = false; } paintList(); } }, t + (st.sortBy === k ? (st.sortDesc ? ' ▼' : ' ▲') : ''));
    const allOn = rows.length && rows.every((r) => st.sel.has(r.name));
    const tb = h('table', { class: 'grid files' }, h('tr', {},
      h('th', { style: { width: '28px' } }, h('input', { type: 'checkbox', checked: !!allOn, onchange: (e) => { rows.forEach((r) => (e.target.checked ? st.sel.add(r.name) : st.sel.delete(r.name))); paint(); } })),
      th('name', '名稱'), th('size', '大小'), th('packed', '壓縮後'), th('mtime', '修改時間')));
    if (st.cwd && !st.q) tb.append(h('tr', { class: 'up', ondblclick: up, onclick: up }, h('td'), h('td', { colspan: 4 }, '⬆️ 上一層')));
    for (const r of rows) {
      const tr = h('tr', { class: (st.sel.has(r.name) ? 'sel ' : '') + (st.previewName === r.name ? 'cur' : '') },
        h('td', {}, h('input', { type: 'checkbox', checked: st.sel.has(r.name), onclick: (e) => e.stopPropagation(), onchange: (e) => { e.target.checked ? st.sel.add(r.name) : st.sel.delete(r.name); paint(); } })),
        h('td', { title: r.name }, F.icon(r.label, r.dir), ' ', r.label, r.encrypted ? ' 🔒' : '', r.dir && r.count ? h('span', { class: 'muted small' }, '　' + r.count + ' 個檔案') : null),
        h('td', { class: 'num' }, r.dir && !r.size ? '' : F.size(r.size)), h('td', { class: 'num muted' }, r.packed ? F.size(r.packed) : ''), h('td', { class: 'small muted' }, r.mtime || ''));
      tr.onclick = () => { if (r.dir) return; st.previewName = r.name; el.querySelectorAll('tr.cur').forEach((x) => x.classList.remove('cur')); tr.classList.add('cur'); preview(r.name); };
      tr.ondblclick = () => { if (r.dir) { st.cwd = r.name; st.q = ''; st.previewName = ''; paint(); } else openFile(r.name); };
      tr.oncontextmenu = (e) => { e.preventDefault(); if (!st.sel.has(r.name)) { st.sel.clear(); st.sel.add(r.name); paint(); } rowMenu(e, r); };
      tb.append(tr);
    }
    if (!rows.length) tb.append(h('tr', {}, h('td', { colspan: 5, class: 'empty' }, st.q ? '找不到符合的檔案' : '這個資料夾是空的')));
    el.append(tb);
  }
  function up() { st.cwd = st.cwd.includes('/') ? st.cwd.slice(0, st.cwd.lastIndexOf('/')) : ''; st.previewName = ''; paint(); }

  function rowMenu(e, r) {
    const anchor = h('span', { style: { position: 'fixed', left: e.clientX + 'px', top: e.clientY + 'px' } });
    document.body.append(anchor);
    UI.menu(anchor, [
      { text: '👁️ 預覽', hidden: r.dir, run: () => preview(r.name) },
      { text: '🚀 用電腦預設程式開啟', hidden: r.dir, run: () => openFile(r.name) },
      { text: '📤 提取所選到…', run: () => extract(true) },
      { text: '📋 複製到 Windows', run: copyClip },
      null,
      { text: '✏️ 重新命名', hidden: !canEdit(), run: () => rename(r) },
      { text: '🗑️ 從壓縮檔刪除', hidden: !canEdit(), run: delSelected },
    ]);
    setTimeout(() => anchor.remove(), 0);
  }
  function canEdit() { return ['zip', 'zipx'].includes(((st.info || {}).fmt || '').replace('-sfx', '')) && P.can('ARC', 2); }

  async function preview(name) {
    const pv = document.getElementById('pv');
    if (!pv) return;
    pv.innerHTML = '';
    pv.append(h('div', { class: 'muted' }, '讀取中…'));
    try {
      const r = await P.api('arc_preview', { path: st.path, name, encoding: st.encoding });
      pv.innerHTML = '';
      pv.append(h('div', { class: 'pv-head' }, h('b', {}, F.base(name)), h('span', { class: 'grow' }), h('button', { class: 'small', onclick: () => openFile(name) }, '開啟')));
      if (r.kind === 'image') pv.append(h('img', { src: 'data:' + r.mime + ';base64,' + r.b64, alt: name }));
      else if (r.kind === 'text') pv.append(h('pre', {}, r.text), r.truncated ? h('div', { class: 'muted small' }, '（只顯示前 512 KB）') : null);
      else if (r.kind === 'binary') pv.append(h('div', { class: 'muted small' }, '這是二進位檔，前面幾個位元組：'), h('pre', { class: 'hex' }, r.text));
      else pv.append(h('p', {}, r.text || '無法預覽'));
    } catch (e) { pv.innerHTML = ''; pv.append(h('div', { class: 'err-msg' }, e.message)); }
  }

  async function openFile(name) {
    try { await P.api('arc_open', { path: st.path, name, encoding: st.encoding }); } catch (e) { UI.toast(e.message, 'err'); }
  }

  async function extract(ask) {
    const members = selectedMembers();
    let dest = '';
    if (ask || members.length) {
      dest = await P.pickFolder(F.dir(st.path));
      if (!dest) return;
    }
    const spec = { src: st.path, mode: dest ? 'custom' : 'smart', dest, encoding: st.encoding };
    if (members.length) spec.members = members;
    submit([{ kind: 'extract', spec }]);
  }

  async function copyClip() {
    const members = selectedMembers();
    if (!members.length) { UI.toast('請先勾選要複製的檔案', 'err'); return; }
    UI.toast('解出並掃毒中…', '');
    try { const r = await P.api('arc_copy', { path: st.path, members, encoding: st.encoding }); UI.toast('已複製 ' + r.count + ' 項，到檔案總管按 Ctrl+V 貼上', 'ok'); } catch (e) { UI.toast(e.message, 'err'); }
  }

  async function submit(jobs) {
    try { await P.api('job_submit', { jobs }); UI.toast('已加入任務中心', 'ok'); App.go('tasks'); } catch (e) { UI.toast(e.message, 'err'); }
  }

  // ------------------------------------------------------------------ ZIP 編輯
  function editMenu(btn) {
    UI.menu(btn, [
      { text: '➕ 加入檔案到目前資料夾', run: async () => { const r = await P.pickFiles('any', true); if (r.length) edit({ add: r, add_to: st.cwd }); } },
      { text: '📁 加入資料夾到目前資料夾', run: async () => { const r = await P.pickFolder(); if (r) edit({ add: [r], add_to: st.cwd }); } },
      { text: '🆕 新增資料夾', run: async () => { const n = await UI.prompt('新資料夾名稱', '新資料夾'); if (n) edit({ mkdir: (st.cwd ? st.cwd + '/' : '') + n }); } },
      { text: '✏️ 重新命名所選', hidden: st.sel.size !== 1, run: () => rename({ name: Array.from(st.sel)[0] }) },
      { text: '🗑️ 刪除所選', hidden: !st.sel.size, run: delSelected },
    ]);
  }
  async function rename(r) {
    const old = r.name;
    const nn = await UI.prompt('新名稱', F.base(old));
    if (!nn || nn === F.base(old)) return;
    const dir = old.includes('/') ? old.slice(0, old.lastIndexOf('/') + 1) : '';
    edit({ rename: { [old]: dir + nn } });
  }
  async function delSelected() {
    const m = selectedMembers();
    if (!m.length) return;
    if (!(await UI.confirm('從壓縮檔裡刪除 ' + m.length + ' 個項目？（會先寫到暫存檔，成功才取代原檔）', '刪除'))) return;
    edit({ delete: m });
  }
  async function edit(body) {
    try {
      UI.toast('修改壓縮檔中…', '');
      await P.api('zip_edit', Object.assign({ path: st.path, encoding: st.encoding }, body));
      UI.toast('壓縮檔已更新', 'ok');
      st.sel.clear();
      await load(); paint();
    } catch (e) { UI.toast(e.message, 'err'); }
  }

  App.register('browse', page);
})(window);
