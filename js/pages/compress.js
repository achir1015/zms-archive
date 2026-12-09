/* 壓縮：選來源 → 格式、等級、密碼（可自動產生）、加密檔名、分卷、壓縮前掃毒 → 輸出位置。 */
(function (global) {
  'use strict';
  const { h } = UI;
  const P = Platform;
  const st = { sources: [], fmt: 'zip', level: 5, password: '', gen: false, encNames: false, volume: '', delSrc: false, out: '', each: false, zipCrypto: false, scan: true, test: true };

  const page = {
    async render(main, arg) {
      if (arg && arg.sources) arg.sources.forEach((p) => { if (!st.sources.includes(p)) st.sources.push(p); });
      try { const pf = await P.get('pref'); if (pf.fmt && !arg) st.fmt = pf.fmt; if (pf.level != null && !arg) st.level = pf.level; } catch (e) { /* 預設值 */ }
      const eng = App.engines || {};
      const fmts = (eng.formats || []).filter((f) => f.create);
      const box = h('div', { class: 'grid2' });
      main.append(h('div', { class: 'card' }, h('h2', {}, '🗜️ 壓縮檔案'), h('p', { class: 'hint' }, '壓縮前會先做病毒與木馬檢查，乾淨才壓縮。做出來的 ZIP／7Z 可以用 Windows、7-Zip、WinRAR 直接打開。'), box));
      const left = h('div'), right = h('div');
      box.append(left, right);
      const paint = () => { paintSources(left, paint); paintOpts(right, fmts, paint); };
      paint();
    },
    onDrop(paths) { paths.forEach((p) => { if (!st.sources.includes(p)) st.sources.push(p); }); App.go('compress'); return true; },
  };

  function paintSources(el, repaint) {
    el.innerHTML = '';
    el.append(h('h3', {}, '1. 要壓縮的檔案或資料夾'), App.pickRow((r) => { r.forEach((p) => { if (!st.sources.includes(p)) st.sources.push(p); }); repaint(); }));
    const list = h('div', { class: 'srclist' });
    if (!st.sources.length) list.append(h('div', { class: 'empty' }, '還沒有選擇。也可以在檔案總管選取檔案 → 右鍵「資料助秘：壓縮與掃毒」。'));
    st.sources.forEach((p, i) => list.append(h('div', { class: 'srcitem' }, h('span', {}, F.icon(p)), h('div', { class: 'grow' }, h('b', {}, F.base(p)), h('div', { class: 'muted small' }, F.dir(p))),
      h('button', { class: 'small', onclick: () => { st.sources.splice(i, 1); repaint(); } }, '✕'))));
    el.append(list);
    if (st.sources.length > 1) el.append(h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: st.each, onchange: (e) => { st.each = e.target.checked; repaint(); } }), ' 每個項目各自壓成一個壓縮檔（批次）'));
  }

  function paintOpts(el, fmts, repaint) {
    el.innerHTML = '';
    const f = fmts.find((x) => x.id === st.fmt) || fmts[0] || { id: 'zip', encrypt: true };
    const fmtSel = h('select', { onchange: (e) => { st.fmt = e.target.value; repaint(); } }, fmts.map((x) => h('option', { value: x.id }, x.name + '　' + x.desc)));
    fmtSel.value = f.id;
    const lv = h('select', { onchange: (e) => { st.level = +e.target.value; } }, Object.entries((App.engines || {}).levels || { 5: '標準' }).map(([k, t]) => h('option', { value: k }, t)));
    lv.value = String(st.level);
    const pw = h('input', { type: 'text', value: st.password, placeholder: '不加密就留空白', disabled: st.gen || !f.encrypt, oninput: (e) => { st.password = e.target.value; meter(); } });
    const bar = h('div', { class: 'strength' }, h('i'));
    const meterTxt = h('span', { class: 'small muted' });
    const meter = () => {
      const s = strength(st.password);
      bar.firstChild.style.width = s * 25 + '%';
      bar.dataset.s = s;
      meterTxt.textContent = st.password ? ['很弱', '弱', '普通', '強', '很強'][s] : '';
    };
    const genBtn = h('button', { class: 'small', disabled: !f.encrypt, onclick: async () => { const r = await P.api('pw_generate', { length: 16 }); st.password = r.password; pw.value = r.password; meter(); } }, '🎲 產生強密碼');
    const pickPw = h('button', { class: 'small', disabled: !f.encrypt, onclick: pickFromVault }, '🔑 從密碼庫選');
    async function pickFromVault() {
      const r = await P.get('pw_list');
      const list = h('div', { class: 'pick-list' });
      const close = UI.dialog({ title: '從密碼庫選密碼', body: list, buttons: [{ text: '取消' }] });
      r.rows.slice(0, 80).forEach((x) => list.append(h('button', { class: 'pick', onclick: async () => { const v = await P.api('pw_reveal', { id: x.id }); st.password = v.password; pw.value = v.password; meter(); close(); } }, (x.favorite ? '⭐ ' : '') + (x.label || '（未命名）'), h('small', { class: 'muted' }, '　' + x.category + '　' + x.masked))));
      if (!r.rows.length) list.append(h('p', {}, '密碼庫還是空的'));
    }
    const out = h('input', { value: st.out, placeholder: st.each ? '輸出資料夾（空白＝各自來源旁邊）' : '空白＝第一個來源旁邊，自動命名', oninput: (e) => { st.out = e.target.value; } });
    const scanCan = P.can('SCAN', 2);
    el.append(
      h('h3', {}, '2. 壓縮設定'),
      h('div', { class: 'form' },
        h('label', {}, '格式', fmtSel),
        h('label', {}, '壓縮等級', lv),
        f.encrypt ? h('div', {},
          h('label', {}, '密碼', h('div', { class: 'row-flex' }, pw, genBtn, pickPw)),
          h('div', { class: 'row-flex' }, bar, meterTxt),
          h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: st.gen, onchange: (e) => { st.gen = e.target.checked; repaint(); } }), ' 每個壓縮檔自動產生不同的新密碼（完成後顯示，並存到密碼庫）'),
          f.id === '7z' ? h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: st.encNames, onchange: (e) => { st.encNames = e.target.checked; } }), ' 連檔名也加密（沒有密碼看不到裡面有什麼）') : null,
          f.id === 'zip' ? h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: st.zipCrypto, onchange: (e) => { st.zipCrypto = e.target.checked; } }), ' 用舊式 ZipCrypto 加密（給 Windows 內建解壓縮用；預設 AES-256 比較安全）') : null)
          : h('p', { class: 'hint small' }, '這個格式不支援密碼，要加密請選 ZIP 或 7Z。'),
        h('label', {}, '分卷大小（MB，空白＝不分卷）', h('div', { class: 'row-flex' },
          h('input', { type: 'number', min: 0, step: 1, value: st.volume, style: { width: '120px' }, oninput: (e) => { st.volume = e.target.value; } }),
          [['10', '10 MB'], ['25', '25 MB（Email）'], ['100', '100 MB'], ['4000', '4 GB（隨身碟 FAT32）']].map(([v, t]) => h('button', { class: 'small', onclick: () => { st.volume = v; repaint(); } }, t)))),
        h('label', {}, st.each ? '輸出資料夾' : '輸出檔案', h('div', { class: 'row-flex' }, out,
          h('button', { class: 'small', onclick: async () => { const d = await P.pickFolder(); if (d) { st.out = st.each ? d : F.join(d, ''); out.value = st.out; } } }, '選擇資料夾'))),
        h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: st.test, onchange: (e) => { st.test = e.target.checked; } }), ' 壓縮完成後自動測試一次（確認可以正確解開）'),
        h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: st.delSrc, onchange: (e) => { st.delSrc = e.target.checked; } }), ' 壓縮並測試成功後刪除原始檔案'),
        h('label', { class: 'small', title: scanCan ? '' : '只有防毒中心維護權限的人可以關掉' }, h('input', { type: 'checkbox', checked: st.scan, disabled: !scanCan, onchange: (e) => { st.scan = e.target.checked; } }), ' 壓縮前掃描病毒與木馬（乾淨才壓縮）')),
      h('div', { class: 'row-flex', style: { marginTop: '12px' } }, h('span', { class: 'grow' }),
        h('button', { class: 'primary big', disabled: !st.sources.length, onclick: start }, '🗜️ 開始壓縮')));
    meter();
  }

  function strength(pw) {
    if (!pw) return 0;
    let s = 0;
    if (pw.length >= 8) s++;
    if (pw.length >= 12) s++;
    if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
    if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) s++;
    return Math.min(4, s);
  }

  async function start() {
    const base = { fmt: st.fmt, level: st.level, password: st.gen ? '' : st.password, gen_password: st.gen, encrypt_names: st.encNames, zip_crypto: st.zipCrypto,
      volume_mb: +st.volume || 0, delete_sources: st.delSrc, test_after: st.test, scan_before_compress: st.scan ? null : false };
    let jobs;
    if (st.each && st.sources.length > 1) {
      jobs = st.sources.map((s) => ({ kind: 'compress', spec: Object.assign({}, base, { sources: [s], out: st.out ? F.join(st.out, F.base(s).replace(/\.[^.\\]+$/, '')) : '' }) }));
    } else {
      let out = st.out;
      if (out && /[\\/]$/.test(out)) out = F.join(out, F.base(st.sources[0]).replace(/\.[^.\\]+$/, '') + (st.sources.length > 1 ? '等' + st.sources.length + '項' : ''));
      jobs = [{ kind: 'compress', spec: Object.assign({}, base, { sources: st.sources.slice(), out }) }];
    }
    try {
      await P.api('job_submit', { jobs });
      P.api('pref', { fmt: st.fmt, level: st.level }).catch(() => 0);
      UI.toast('開始壓縮 ' + jobs.length + ' 個', 'ok');
      st.sources = []; st.out = ''; if (!st.gen) st.password = '';
      App.go('tasks');
    } catch (e) { UI.toast(e.message, 'err'); }
  }

  App.register('compress', page);
})(window);
