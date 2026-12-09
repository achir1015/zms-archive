/* 任務中心：待處理清單（多選後一次修改配置、單一項目展開細調）→ 開始執行；下方即時任務與歷史紀錄。 */
(function (global) {
  'use strict';
  const { h } = UI;
  const P = Platform;

  const PURPOSES = [
    ['extract_smart', '📤 智慧解壓縮', '包內只有一個資料夾就直接解出，否則建立同名資料夾'],
    ['extract_folder', '📁 解壓縮到同名資料夾', '一律建立和壓縮檔同名的資料夾'],
    ['extract_here', '📥 解壓縮到這裡', '直接解在壓縮檔旁邊'],
    ['extract_to', '📂 解壓縮到指定資料夾', '選一個資料夾，每個壓縮檔各建一個子資料夾'],
    ['test', '🩺 測試完整性', '不解出檔案，只檢查是否損壞、密碼對不對'],
    ['repair', '🛠️ 修復取回', '損壞的壓縮檔：救回 CRC 正確的完整檔案'],
    ['convert7z', '🔄 轉成 7Z', '解開後重新壓成 7Z（壓得更小）'],
    ['convertzip', '🔄 轉成 ZIP', '解開後重新壓成 ZIP（相容性最好）'],
    ['scan', '🛡️ 只掃毒', '用 Defender／KicomAV／內建規則檢查'],
  ];
  const KN = { extract: '解壓縮', compress: '壓縮', convert: '轉換格式', test: '測試', repair: '修復', scan: '掃毒', special: '特殊壓縮' };
  const PNAME = Object.fromEntries(PURPOSES.map((p) => [p[0], p[1]]));
  const state = { rows: [], sel: new Set(), open: new Set(), filter: 'all', seq: 1 };

  function addPaths(paths, purpose) {
    let n = 0;
    for (const p of paths) {
      if (state.rows.some((r) => r.path === p)) continue;
      state.rows.push({ id: state.seq++, path: p, purpose: purpose || 'extract_smart', password: '', dest: '', delete_source: false, overwrite: 'rename', encoding: 'auto', info: null });
      n++;
    }
    return n;
  }

  function toJob(r) {
    const base = { src: r.path };
    if (r.password) base.password = r.password;
    if (r.encoding !== 'auto') base.encoding = r.encoding;
    const p = r.purpose;
    if (p.startsWith('extract_')) {
      const mode = { extract_smart: 'smart', extract_folder: 'folder', extract_here: 'here', extract_to: 'custom_sub' }[p];
      return { kind: 'extract', spec: Object.assign(base, { mode, dest: r.dest, delete_source: r.delete_source, overwrite: r.overwrite }) };
    }
    if (p === 'test') return { kind: 'test', spec: base };
    if (p === 'repair') return { kind: 'repair', spec: Object.assign(base, r.dest ? { dest: r.dest } : {}) };
    if (p === 'convert7z' || p === 'convertzip') return { kind: 'convert', spec: Object.assign(base, { fmt: p === 'convert7z' ? '7z' : 'zip', dest: r.dest, keep_password: !!r.keep_password, delete_source: r.delete_source }) };
    return { kind: 'scan', spec: { paths: [r.path] } };
  }

  const page = {
    async render(main, arg) {
      if (arg && arg.add) {
        const info = await P.api('path_info', { paths: arg.add }).catch(() => []);
        const arcs = info.filter((x) => x.type === 'archive').map((x) => x.path);
        const n = addPaths(arcs.length ? arcs : arg.add, arg.purpose);
        if (n) UI.toast('加入 ' + n + ' 個壓縮檔，確認設定後按「開始執行」', 'ok');
      }
      const pend = h('div', { class: 'card' });
      const live = h('div');
      const filterBar = h('div', { class: 'row-flex' });
      main.append(pend,
        h('div', { class: 'card' },
          h('div', { class: 'row-flex' }, h('h2', { class: 'grow', style: { margin: 0 } }, '執行中與完成的任務'), filterBar,
            h('button', { onclick: async () => { await P.api('job_remove', { finished: true }); Jobs.refresh(); } }, '🧹 清除已完成'),
            h('button', { onclick: history }, '📜 歷史紀錄')),
          h('div', { style: { marginTop: '10px' } }, live)));
      paintPending(pend);
      const FILTERS = [['all', '全部'], ['need', '需要處理'], ['running', '執行中'], ['done', '完成'], ['failed', '失敗']];
      const fn = {
        all: null,
        need: (j) => ['need_password', 'blocked', 'infected'].includes(j.status),
        running: (j) => ['queued', 'running'].includes(j.status),
        done: (j) => j.status === 'done',
        failed: (j) => ['failed', 'cancelled'].includes(j.status),
      };
      let m = null;
      const paintFilter = () => {
        filterBar.innerHTML = '';
        FILTERS.forEach(([k, t]) => filterBar.append(h('button', { class: 'small chip' + (state.filter === k ? ' on' : ''), onclick: () => { state.filter = k; paintFilter(); if (m) { m.opts.filter = fn[k]; live._sig = ''; Jobs.paint(m); } } }, t)));
      };
      paintFilter();
      m = Jobs.mount(live, { filter: fn[state.filter], empty: '目前沒有任務。上方加入壓縮檔後按「開始執行」。' });
    },
    onDrop(paths) {
      P.api('path_info', { paths }).then((info) => {
        const arcs = info.filter((x) => x.type === 'archive').map((x) => x.path);
        if (!arcs.length) { App.go('compress', { sources: paths }); return; }
        const n = addPaths(arcs);
        UI.toast('加入 ' + n + ' 個壓縮檔', 'ok');
        App.go('tasks');
      });
      return true;
    },
  };

  function paintPending(box) {
    box.innerHTML = '';
    const rows = state.rows;
    const allOn = rows.length && rows.every((r) => state.sel.has(r.id));
    const selRows = rows.filter((r) => state.sel.has(r.id));
    box.append(h('div', { class: 'row-flex' },
      h('h2', { class: 'grow', style: { margin: 0 } }, '📋 待處理的壓縮檔 ', h('span', { class: 'muted small' }, rows.length ? rows.length + ' 個' : '')),
      h('button', { onclick: async () => { const r = await P.pickFiles('archive', true); if (r.length) { addPaths(r); paintPending(box); } } }, '➕ 加入壓縮檔'),
      h('button', { onclick: async () => { const d = await P.pickFolder(); if (!d) return; const list = await P.api('fs_list', { path: d }); const arcs = list.items.filter((x) => x.type === 'archive').map((x) => x.path); addPaths(arcs); paintPending(box); UI.toast(arcs.length ? '加入 ' + arcs.length + ' 個壓縮檔' : '這個資料夾裡沒有壓縮檔', arcs.length ? 'ok' : ''); } }, '📁 加入資料夾裡的壓縮檔'),
      rows.length ? h('button', { onclick: () => { state.rows = []; state.sel.clear(); paintPending(box); } }, '清空') : null));
    if (!rows.length) {
      box.append(h('div', { class: 'empty' }, '把壓縮檔拖到這個視窗、從檔案總管右鍵選「資料助秘：解壓縮」，或按「加入壓縮檔」。可以一次加入很多個，再一起設定。'));
      return;
    }
    // 多選後一次修改配置
    const cfg = h('div', { class: 'cfg-panel' + (selRows.length ? '' : ' dim') });
    if (selRows.length) {
      const pur = h('select', {}, PURPOSES.map(([k, t]) => h('option', { value: k }, t)));
      pur.value = selRows[0].purpose;
      const desc = h('div', { class: 'purpose hint small' });
      const dest = h('input', { placeholder: '指定資料夾（「解壓縮到指定資料夾」、轉換、修復時使用；空白＝壓縮檔旁邊）', value: selRows[0].dest || '' });
      const pw = h('input', { type: 'password', placeholder: '密碼（空白＝自動試密碼庫）' });
      const del = h('input', { type: 'checkbox' });
      const sum = () => { desc.textContent = (PURPOSES.find((p) => p[0] === pur.value) || [])[2] || ''; };
      pur.onchange = sum; sum();
      cfg.append(h('div', { class: 'row-flex' }, h('b', {}, '修改所選配置（' + selRows.length + ' 項）'), h('span', { class: 'grow' })),
        h('div', { class: 'grid2' },
          h('label', {}, '用途', pur, desc),
          h('label', {}, '輸出位置', h('div', { class: 'row-flex' }, dest, h('button', { class: 'small', onclick: async () => { const d = await P.pickFolder(); if (d) dest.value = d; } }, '選擇')))),
        h('div', { class: 'row-flex' }, pw, h('label', { class: 'small' }, del, ' 成功後刪除原壓縮檔（含分卷）'), h('span', { class: 'grow' }),
          h('button', { class: 'primary', onclick: () => {
            if (pur.value === 'extract_to' && !dest.value) { UI.toast('請先選擇要解壓縮到哪個資料夾', 'err'); return; }
            selRows.forEach((r) => { r.purpose = pur.value; r.dest = dest.value; if (pw.value) r.password = pw.value; r.delete_source = del.checked; });
            UI.toast('已套用到 ' + selRows.length + ' 項', 'ok'); paintPending(box);
          } }, '套用到 ' + selRows.length + ' 項')));
    } else cfg.append(h('span', { class: 'hint' }, '勾選左邊的項目，就能一次修改用途、輸出位置、密碼。'));
    box.append(cfg);

    const tb = h('table', { class: 'pend' });
    tb.append(h('tr', {},
      h('th', { style: { width: '32px' } }, h('input', { type: 'checkbox', checked: !!allOn, onchange: (e) => { rows.forEach((r) => (e.target.checked ? state.sel.add(r.id) : state.sel.delete(r.id))); paintPending(box); } })),
      h('th', {}, '壓縮檔'), h('th', {}, '用途'), h('th', {}, '輸出'), h('th', {}, '')));
    for (const r of rows) {
      const open = state.open.has(r.id);
      tb.append(h('tr', { class: state.sel.has(r.id) ? 'sel' : '' },
        h('td', {}, h('input', { type: 'checkbox', checked: state.sel.has(r.id), onchange: (e) => { e.target.checked ? state.sel.add(r.id) : state.sel.delete(r.id); paintPending(box); } })),
        h('td', {}, h('b', { title: r.path }, F.icon(r.path), ' ', F.base(r.path)), h('div', { class: 'muted small' }, F.dir(r.path)),
          r.info ? h('div', { class: 'small' }, infoLine(r.info)) : null),
        h('td', {}, PNAME[r.purpose], r.password ? h('span', { class: 'pill' }, '🔑 已填密碼') : null, r.delete_source ? h('span', { class: 'pill warn' }, '完成後刪除') : null),
        h('td', { class: 'small' }, r.dest || h('span', { class: 'muted' }, '壓縮檔旁邊')),
        h('td', { style: { whiteSpace: 'nowrap' } },
          h('button', { class: 'small', onclick: () => { open ? state.open.delete(r.id) : state.open.add(r.id); paintPending(box); } }, open ? '收合' : '展開調整'),
          h('button', { class: 'small', title: '移除', onclick: () => { state.rows = state.rows.filter((x) => x !== r); state.sel.delete(r.id); paintPending(box); } }, '✕'))));
      if (open) tb.append(h('tr', { class: 'expand' }, h('td', {}), h('td', { colspan: 4 }, rowEditor(r, box))));
    }
    box.append(h('div', { class: 'tbl-wrap' }, tb));
    box.append(h('div', { class: 'row-flex', style: { marginTop: '10px' } },
      h('span', { class: 'hint small grow' }, '開始前會依公司政策掃毒：解壓縮前檢查、解壓縮後再檢查，發現問題會停下來問您。'),
      h('button', { class: 'primary big', onclick: () => start(box, selRows.length ? selRows : rows) }, '▶ 開始執行' + (selRows.length ? '（所選 ' + selRows.length + ' 項）' : '（全部 ' + rows.length + ' 項）'))));
  }

  function infoLine(i) {
    if (i.error && !i.entries) return '⚠️ ' + i.error;
    const bits = [i.fmt_name || i.fmt, (i.files || 0) + ' 個檔案', F.size(i.total || 0)];
    if (i.volumes > 1) bits.push(i.volumes + ' 個分卷');
    if (i.need_password) bits.push('🔒 需要密碼（檔名也加密）');
    else if (i.encrypted) bits.push('🔒 有密碼');
    if (i.password_from) bits.push('✅ ' + i.password_from);
    return bits.join('　');
  }

  function rowEditor(r, box) {
    const pur = h('select', { onchange: (e) => { r.purpose = e.target.value; } }, PURPOSES.map(([k, t]) => h('option', { value: k }, t)));
    pur.value = r.purpose;
    const dest = h('input', { value: r.dest, placeholder: '空白＝壓縮檔旁邊', oninput: (e) => { r.dest = e.target.value; } });
    const pw = h('input', { type: 'password', value: r.password, placeholder: '空白＝自動試密碼庫', oninput: (e) => { r.password = e.target.value; } });
    const ow = h('select', { onchange: (e) => { r.overwrite = e.target.value; } }, h('option', { value: 'rename' }, '同名時自動改名'), h('option', { value: 'overwrite' }, '同名時覆蓋'), h('option', { value: 'skip' }, '同名時略過'));
    ow.value = r.overwrite;
    const enc = h('select', { onchange: (e) => { r.encoding = e.target.value; } }, [['auto', '自動判斷'], ['cp950', '繁體 Big5'], ['gbk', '簡體 GBK'], ['shift_jis', '日文 Shift-JIS'], ['utf-8', 'UTF-8']].map(([v, t]) => h('option', { value: v }, t)));
    enc.value = r.encoding;
    const del = h('input', { type: 'checkbox', checked: r.delete_source, onchange: (e) => { r.delete_source = e.target.checked; } });
    const keep = h('input', { type: 'checkbox', checked: !!r.keep_password, onchange: (e) => { r.keep_password = e.target.checked; } });
    return h('div', { class: 'form grid2' },
      h('label', {}, '用途', pur),
      h('label', {}, '輸出位置', h('div', { class: 'row-flex' }, dest, h('button', { class: 'small', onclick: async () => { const d = await P.pickFolder(F.dir(r.path)); if (d) { r.dest = d; dest.value = d; } } }, '選擇'))),
      h('label', {}, '密碼', pw),
      h('label', {}, '同名檔案', ow),
      h('label', {}, '舊壓縮檔檔名編碼（亂碼時調整）', enc),
      h('div', {}, h('label', { class: 'small' }, del, ' 成功後刪除原壓縮檔'), h('br'), h('label', { class: 'small' }, keep, ' 轉換格式時沿用原本的密碼')),
      h('div', { class: 'row-flex' },
        h('button', { onclick: async () => {
          try { r.info = await P.api('arc_info', { path: r.path, password: r.password || undefined, encoding: r.encoding }); paintPending(box); } catch (e) { UI.toast(e.message, 'err'); }
        } }, '🔎 檢查內容與密碼'),
        h('button', { onclick: () => App.go('browse', { path: r.path }) }, '📂 打開瀏覽'),
        h('button', { class: 'primary', onclick: () => start(box, [r]) }, '▶ 只執行這一項')));
  }

  async function start(box, list) {
    for (const r of list) if (r.purpose === 'extract_to' && !r.dest) { UI.toast('「' + F.base(r.path) + '」還沒選要解壓縮到哪個資料夾', 'err'); return; }
    try {
      const jobs = list.map(toJob);
      await P.api('job_submit', { jobs });
      const ids = new Set(list.map((r) => r.id));
      state.rows = state.rows.filter((r) => !ids.has(r.id));
      ids.forEach((i) => state.sel.delete(i));
      UI.toast('已開始 ' + jobs.length + ' 個任務', 'ok');
      paintPending(box);
      Jobs.refresh();
    } catch (e) { UI.toast(e.message, 'err'); }
  }

  async function history() {
    const rows = await P.get('job_history', { limit: 300 });
    const tb = h('table', { class: 'grid' }, h('tr', {}, h('th', {}, '時間'), h('th', {}, '種類'), h('th', {}, '項目'), h('th', {}, '結果'), h('th', {}, '說明'), h('th', {}, '使用者')));
    rows.forEach((r) => tb.append(h('tr', {}, h('td', { class: 'small' }, r.created_at), h('td', {}, KN[r.kind] || r.kind), h('td', { title: r.src }, r.title), h('td', {}, F.pill(r.status)), h('td', { class: 'small' }, r.message), h('td', { class: 'small' }, r.uid))));
    UI.dialog({ title: '📜 任務歷史紀錄（最近 300 筆）', width: '1000px', body: rows.length ? h('div', { class: 'tbl-wrap', style: { maxHeight: '65vh' } }, tb) : h('p', {}, '還沒有紀錄'), buttons: [{ text: '關閉', cls: 'primary' }] });
  }

  App.register('tasks', page);
})(window);
