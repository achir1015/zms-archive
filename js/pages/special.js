/* 特殊壓縮：批次縮小圖片、影片、PDF。每個檔案各自顯示結果，失敗會寫原因，可以換輸出資料夾單獨重試。 */
(function (global) {
  'use strict';
  const { h } = UI;
  const P = Platform;
  const KN = { image: '🖼️ 圖片', video: '🎞️ 影片', pdf: '📕 PDF' };
  const st = { files: [], dest: '', preset: { image: '標準', video: '標準', pdf: '標準' }, opts: { image: {}, video: {}, pdf: {} }, use: { image: true, video: true, pdf: true }, format: 'keep', strip: true, mute: false, batch: '', sel: new Set() };
  let presets = null, tools = {};

  const page = {
    async render(main, arg) {
      if (arg && arg.batch) st.batch = arg.batch;
      if (!presets) { const r = await P.get('special_presets'); presets = r.presets; tools = r.tools; }
      if (arg && arg.paths) await addPaths(arg.paths);
      const left = h('div', { class: 'card' }), right = h('div', { class: 'card' });
      main.append(h('div', { class: 'grid2' }, left, right));
      paintNew(left);
      paintBatches(right);
    },
    onDrop(paths) { addPaths(paths).then(() => App.go('special')); return true; },
  };

  async function addPaths(paths) {
    const r = await P.api('special_expand', { paths });
    r.forEach((x) => { if (!st.files.some((f) => f.path === x.path)) st.files.push(x); });
    if (!r.length) UI.toast('沒有找到圖片、影片或 PDF', 'err');
  }

  function paintNew(el) {
    el.innerHTML = '';
    const total = st.files.reduce((s, f) => s + f.size, 0);
    const cnt = { image: 0, video: 0, pdf: 0 };
    st.files.forEach((f) => { cnt[f.kind] = (cnt[f.kind] || 0) + 1; });
    el.append(h('h2', {}, '🎞️ 特殊壓縮'), h('p', { class: 'hint small' }, '把照片、影片、PDF 變小，方便傳 LINE、Email 或上傳。原始檔不會被修改，結果放在「壓縮後」資料夾。'),
      App.pickRow((r) => addPaths(r).then(() => paintNew(el)), { kind: 'media' }),
      h('div', { class: 'muted small', style: { margin: '6px 0' } }, st.files.length ? '共 ' + st.files.length + ' 個檔案（圖片 ' + cnt.image + '、影片 ' + cnt.video + '、PDF ' + cnt.pdf + '），' + F.size(total) : ''),
      h('div', { class: 'srclist', style: { maxHeight: '180px' } }, st.files.length ? st.files.slice(0, 300).map((f, i) => h('div', { class: 'srcitem' }, F.icon(f.path), h('span', { class: 'grow', title: f.path }, F.base(f.path)), h('span', { class: 'muted small' }, F.size(f.size)), h('button', { class: 'small', onclick: () => { st.files.splice(i, 1); paintNew(el); } }, '✕'))) : h('div', { class: 'empty' }, '選擇檔案或資料夾（會找出裡面所有的圖片、影片、PDF）')),
      st.files.length ? h('button', { class: 'small', onclick: () => { st.files = []; paintNew(el); } }, '清空') : null);
    for (const k of ['image', 'video', 'pdf']) {
      const ok = k === 'image' || (k === 'video' ? tools.ffmpeg : tools.pdf);
      const sel = h('select', { disabled: !ok, onchange: (e) => { st.preset[k] = e.target.value; st.opts[k] = {}; paintNew(el); } }, Object.keys(presets[k]).map((n) => h('option', { value: n }, n)));
      sel.value = st.preset[k];
      const v = Object.assign({}, presets[k][st.preset[k]], st.opts[k]);
      const num = (key, label, min, max) => h('label', { class: 'small' }, label, h('input', { type: 'number', min, max, value: v[key], style: { width: '80px' }, oninput: (e) => { st.opts[k][key] = +e.target.value; } }));
      el.append(h('div', { class: 'cfg-panel' + (ok ? '' : ' dim') },
        h('div', { class: 'row-flex' }, h('label', {}, h('input', { type: 'checkbox', checked: st.use[k] && ok, disabled: !ok, onchange: (e) => { st.use[k] = e.target.checked; } }), ' ', h('b', {}, KN[k])), sel,
          k === 'image' ? [num('max_side', '最長邊（像素）', 320, 10000), num('quality', '品質', 30, 100)] : null,
          k === 'video' ? [num('height', '高度（像素）', 240, 2160), num('crf', '畫質 CRF（越大越小）', 18, 40)] : null,
          k === 'pdf' ? [num('dpi', '圖片解析度 DPI', 60, 300), num('quality', '品質', 30, 100)] : null),
        !ok ? h('div', { class: 'hint small' }, k === 'video' ? '找不到影片編碼器（FFmpeg），請更新程式' : '缺少 PDF 處理元件，請更新程式') : null,
        k === 'image' ? h('div', { class: 'row-flex small' }, '輸出格式',
          h('select', { onchange: (e) => { st.format = e.target.value; } }, [['keep', '維持原格式'], ['jpg', '全部轉 JPG'], ['webp', '全部轉 WebP（最小）']].map(([a, b]) => h('option', { value: a, selected: st.format === a }, b))),
          h('label', {}, h('input', { type: 'checkbox', checked: st.strip, onchange: (e) => { st.strip = e.target.checked; } }), ' 移除拍攝資訊與 GPS 位置')) : null,
        k === 'video' ? h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: st.mute, onchange: (e) => { st.mute = e.target.checked; } }), ' 去掉聲音') : null));
    }
    const dest = h('input', { value: st.dest, placeholder: '空白＝各檔案旁邊的「壓縮後」資料夾', oninput: (e) => { st.dest = e.target.value; } });
    el.append(h('label', {}, '輸出資料夾', h('div', { class: 'row-flex' }, dest, h('button', { class: 'small', onclick: async () => { const d = await P.pickFolder(); if (d) { st.dest = d; dest.value = d; } } }, '選擇'))),
      h('div', { class: 'row-flex', style: { marginTop: '10px' } }, h('span', { class: 'grow' }), h('button', { class: 'primary big', disabled: !st.files.length, onclick: start }, '開始壓縮')));
  }

  function optsFor(k) {
    const o = Object.assign({}, presets[k][st.preset[k]], st.opts[k]);
    if (k === 'image') { o.format = st.format; o.strip_meta = st.strip; }
    if (k === 'video' && st.mute) o.mute = true;
    if (k === 'pdf') o.strip_meta = st.strip;
    return o;
  }

  async function start() {
    const spec = { files: st.files.map((f) => f.path), dest: st.dest, image: optsFor('image'), video: optsFor('video'), pdf: optsFor('pdf'), use_image: st.use.image, use_video: st.use.video && tools.ffmpeg, use_pdf: st.use.pdf && tools.pdf };
    try {
      await P.api('job_submit', { kind: 'special', spec });
      UI.toast('開始處理 ' + st.files.length + ' 個檔案', 'ok');
      st.files = [];
      st.batch = '';
      App.go('special');
    } catch (e) { UI.toast(e.message, 'err'); }
  }

  async function paintBatches(el) {
    el.innerHTML = '';
    el.append(h('h2', {}, '📊 處理結果'));
    const live = h('div');
    el.append(live);
    Jobs.mount(live, { filter: (j) => j.kind === 'special' && ['queued', 'running'].includes(j.status), empty: '' });
    const raw = await P.get('special_batches');
    const agg = new Map();
    raw.forEach((x) => {
      const a = agg.get(x.batch) || { batch: x.batch, at: x.at, n: 0, ok: 0, bad: 0, insz: 0, outsz: 0 };
      a.n += +x.n; a.ok += x.ok; a.bad += x.bad; a.insz += x.insz; a.outsz += x.outsz;
      if (x.at > a.at) a.at = x.at;
      agg.set(x.batch, a);
    });
    const batches = Array.from(agg.values());
    if (!batches.length) { el.append(h('div', { class: 'empty' }, '還沒有處理紀錄')); return; }
    if (!st.batch) st.batch = batches[0].batch;
    const bsel = h('select', { onchange: (e) => { st.batch = e.target.value; st.sel.clear(); paintBatches(el); } }, batches.map((b) => h('option', { value: b.batch }, b.at + '　' + b.n + ' 個檔案（成功 ' + b.ok + '、失敗 ' + b.bad + '）')));
    bsel.value = st.batch;
    const rows = await P.get('special_rows', { batch: st.batch });
    const b = batches.find((x) => x.batch === st.batch) || {};
    el.append(h('div', { class: 'row-flex' }, bsel, h('button', { class: 'small', onclick: () => paintBatches(el) }, '↻')),
      h('div', { class: 'kpis', style: { margin: '8px 0' } },
        h('div', { class: 'kpi' }, h('b', {}, F.size(b.insz)), h('small', {}, '原始')),
        h('div', { class: 'kpi' }, h('b', {}, F.size(b.outsz)), h('small', {}, '壓縮後')),
        h('div', { class: 'kpi' }, h('b', {}, b.insz ? Math.round(100 - (b.outsz * 100) / b.insz) + '%' : '—'), h('small', {}, '省下'))));
    const tb = h('table', { class: 'grid' }, h('tr', {}, h('th', { style: { width: '28px' } }), h('th', {}, '檔案'), h('th', {}, '結果'), h('th', {}, '大小'), h('th', {}, '說明'), h('th', {})));
    rows.forEach((r) => {
      const can = ['failed', 'skipped'].includes(r.status);
      tb.append(h('tr', { class: r.status === 'failed' ? 'bad' : '' },
        h('td', {}, h('input', { type: 'checkbox', checked: st.sel.has(r.id), onchange: (e) => { e.target.checked ? st.sel.add(r.id) : st.sel.delete(r.id); paintRetry(); } })),
        h('td', { title: r.src }, F.icon(r.src), ' ', F.base(r.src)),
        h('td', {}, F.pill(r.status)),
        h('td', { class: 'num small' }, F.size(r.in_size), r.out_size ? ' → ' + F.size(r.out_size) : ''),
        h('td', { class: 'small' + (r.status === 'failed' ? ' err-msg' : '') }, r.message || ''),
        h('td', { style: { whiteSpace: 'nowrap' } },
          r.status === 'done' ? h('button', { class: 'small', onclick: () => P.reveal(r.dest) }, '顯示') : null,
          can ? h('button', { class: 'small', onclick: () => retry([r.id], true) }, '換位置重試') : null)));
    });
    const retryBar = h('div', { class: 'row-flex', style: { marginTop: '8px' } });
    function paintRetry() {
      retryBar.innerHTML = '';
      const failed = rows.filter((r) => ['failed', 'skipped'].includes(r.status)).map((r) => r.id);
      retryBar.append(h('span', { class: 'grow hint small' }, failed.length ? '失敗或略過的檔案可以單獨重試，也可以換一個輸出資料夾（例如原資料夾沒有寫入權限、空間不足）。' : ''),
        failed.length ? h('button', { onclick: () => retry(failed, false) }, '🔁 重試全部失敗的（' + failed.length + '）') : null,
        st.sel.size ? h('button', { class: 'primary', onclick: () => retry(Array.from(st.sel), true) }, '📁 所選 ' + st.sel.size + ' 個換位置重試') : null);
    }
    paintRetry();
    el.append(h('div', { class: 'tbl-wrap', style: { maxHeight: '55vh' } }, tb), retryBar);
  }

  async function retry(ids, askDest) {
    let dest = '';
    if (askDest) { dest = await P.pickFolder(); if (!dest) return; }
    try { await P.api('special_retry', { ids, dest }); UI.toast('重試 ' + ids.length + ' 個檔案', 'ok'); st.sel.clear(); setTimeout(() => App.go('special'), 300); } catch (e) { UI.toast(e.message, 'err'); }
  }

  App.register('special', page);
})(window);
