/* 密碼庫：常用密碼（解壓縮時自動試）、自動收錄成功的密碼、分類／常用／使用紀錄、產生強密碼、加密匯出匯入到別台電腦。 */
(function (global) {
  'use strict';
  const { h } = UI;
  const P = Platform;
  const SRC = { manual: '手動新增', auto: '解壓縮成功自動收錄', generated: '壓縮時產生', import: '匯入', demo: '範例' };
  const LV = ['很弱', '弱', '普通', '強', '很強'];
  const st = { q: '', cat: '', sel: new Set() };

  const page = {
    async render(main) {
      const r = await P.get('pw_list', { q: st.q, category: st.cat });
      const card = h('div', { class: 'card' });
      main.append(card);
      const q = h('input', { type: 'search', placeholder: '🔍 搜尋名稱、分類、壓縮檔', value: st.q, style: { width: '240px' } });
      let t = 0;
      q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { st.q = q.value; App.go('vault'); }, 350); });
      card.append(h('div', { class: 'row-flex' }, h('h2', { class: 'grow', style: { margin: 0 } }, '🔑 密碼庫 ', h('span', { class: 'muted small' }, r.rows.length + ' 個')), q,
        h('button', { class: 'primary', onclick: () => edit(null, r) }, '➕ 新增密碼'),
        h('button', { onclick: () => gen() }, '🎲 產生強密碼'),
        h('button', { onclick: exportPw }, '📤 加密匯出'),
        h('button', { onclick: importPw }, '📥 匯入')),
        h('p', { class: 'hint small' }, '解壓縮遇到有密碼的檔案時，會依「常用 → 命中次數多 → 最近用過」的順序自動試這裡的密碼；手動輸入正確的密碼會自動收錄到「自動收錄」分類。密碼以這台電腦的金鑰加密保存。'));
      const cats = h('div', { class: 'row-flex', style: { margin: '6px 0' } }, h('button', { class: 'small chip' + (!st.cat ? ' on' : ''), onclick: () => { st.cat = ''; App.go('vault'); } }, '全部'),
        r.categories.map((c) => h('button', { class: 'small chip' + (st.cat === c ? ' on' : ''), onclick: () => { st.cat = c; App.go('vault'); } }, c)));
      card.append(cats);
      if (!r.rows.length) { card.append(h('div', { class: 'empty' }, st.q || st.cat ? '沒有符合的密碼' : '密碼庫還是空的。新增常用的密碼，之後解壓縮就會自動幫您試。')); return; }
      const tb = h('table', { class: 'grid' }, h('tr', {},
        h('th', { style: { width: '28px' } }, h('input', { type: 'checkbox', onchange: (e) => { r.rows.forEach((x) => (e.target.checked ? st.sel.add(x.id) : st.sel.delete(x.id))); App.go('vault'); } })),
        h('th', {}, ''), h('th', {}, '名稱'), h('th', {}, '密碼'), h('th', {}, '強度'), h('th', {}, '分類'), h('th', {}, '使用紀錄'), h('th', {}, '來源'), h('th', {})));
      r.rows.forEach((x) => {
        const pwCell = h('span', { class: 'mono' }, x.masked);
        tb.append(h('tr', {},
          h('td', {}, h('input', { type: 'checkbox', checked: st.sel.has(x.id), onchange: (e) => (e.target.checked ? st.sel.add(x.id) : st.sel.delete(x.id)) })),
          h('td', {}, h('button', { class: 'star' + (x.favorite ? ' on' : ''), title: '常用（優先試）', onclick: async () => { await P.api('pw_fav', { id: x.id, on: !x.favorite }); App.go('vault'); } }, x.favorite ? '⭐' : '☆')),
          h('td', {}, h('b', {}, x.label || '（未命名）'), x.archive ? h('div', { class: 'muted small' }, '🗜️ ' + x.archive) : null, x.shared ? h('span', { class: 'pill' }, '全公司共用') : null),
          h('td', { style: { whiteSpace: 'nowrap' } }, pwCell, ' ',
            h('button', { class: 'small', title: '顯示', onclick: async (e) => { const v = await P.api('pw_reveal', { id: x.id }); pwCell.textContent = pwCell.textContent === x.masked ? v.password : x.masked; e.currentTarget.textContent = pwCell.textContent === x.masked ? '👁️' : '🙈'; } }, '👁️'),
            h('button', { class: 'small', title: '複製', onclick: async () => { const v = await P.api('pw_reveal', { id: x.id }); Jobs.copy(v.password); } }, '📋')),
          h('td', {}, h('span', { class: 'strength-pill s' + x.strength }, LV[x.strength]), h('span', { class: 'muted small' }, ' ' + x.length + ' 字')),
          h('td', {}, x.category),
          h('td', { class: 'small' }, '試過 ' + x.use_count + ' 次、成功 ' + x.hit_count + ' 次', x.last_used ? h('div', { class: 'muted' }, '最近 ' + x.last_used) : null),
          h('td', { class: 'small muted' }, SRC[x.source] || x.source),
          h('td', {}, x.mine || r.can_shared ? h('button', { class: 'small', onclick: () => edit(x, r) }, '編輯') : null)));
      });
      card.append(h('div', { class: 'tbl-wrap' }, tb),
        h('div', { class: 'row-flex', style: { marginTop: '8px' } }, h('span', { class: 'grow' }),
          h('button', { class: 'danger', onclick: async () => {
            if (!st.sel.size) { UI.toast('請先勾選要刪除的密碼', 'err'); return; }
            if (!(await UI.confirm('刪除 ' + st.sel.size + ' 個密碼？刪除後無法復原（可以先匯出備份）。', '刪除'))) return;
            const res = await P.api('pw_delete', { ids: Array.from(st.sel) }); st.sel.clear(); UI.toast('已刪除 ' + res.n + ' 個', 'ok'); App.go('vault');
          } }, '🗑️ 刪除所選')));
    },
  };

  async function edit(x, r) {
    const pw = h('input', { type: 'text', placeholder: x ? '不修改請留空白' : '密碼', autocomplete: 'off' });
    const label = h('input', { value: x ? x.label : '', placeholder: '名稱（例如：客戶A 報價檔）' });
    const cat = h('input', { value: x ? x.category : (st.cat || '一般'), list: 'pwcats' });
    const dl = h('datalist', { id: 'pwcats' }, r.categories.map((c) => h('option', { value: c })));
    const fav = h('input', { type: 'checkbox', checked: x ? x.favorite : false });
    const shared = h('input', { type: 'checkbox', checked: x ? x.shared : false, disabled: !r.can_shared });
    const meter = h('div', { class: 'small muted' });
    pw.addEventListener('input', () => { meter.textContent = pw.value ? '強度：' + LV[strength(pw.value)] : ''; });
    UI.dialog({ title: x ? '編輯密碼' : '新增密碼', body: h('div', { class: 'form' }, h('label', {}, '密碼', h('div', { class: 'row-flex' }, pw, h('button', { class: 'small', onclick: async () => { const g = await P.api('pw_generate', { length: 16 }); pw.value = g.password; pw.dispatchEvent(new Event('input')); } }, '🎲 產生'))), meter,
      h('label', {}, '名稱', label), h('label', {}, '分類', cat, dl), h('label', { class: 'small' }, fav, ' 常用（解壓縮時優先試）'),
      h('label', { class: 'small', title: r.can_shared ? '' : '需要密碼庫維護權限' }, shared, ' 全公司共用（所有同事解壓縮時都會試）')),
    buttons: [{ text: '取消' }, { text: '儲存', cls: 'primary', onclick: async () => {
      if (!x && !pw.value) { UI.toast('請輸入密碼', 'err'); return false; }
      try { await P.api('pw_save', { id: x ? x.id : null, password: pw.value || null, label: label.value, category: cat.value, favorite: fav.checked, shared: shared.checked }); UI.toast('已儲存', 'ok'); App.go('vault'); } catch (e) { UI.toast(e.message, 'err'); return false; }
    } }] });
  }

  function strength(pw) {
    let s = 0;
    if (pw.length >= 8) s++;
    if (pw.length >= 12) s++;
    if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
    if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) s++;
    return Math.min(4, s);
  }

  async function gen() {
    const len = h('input', { type: 'number', min: 8, max: 64, value: 16, style: { width: '80px' } });
    const sym = h('input', { type: 'checkbox', checked: true });
    const out = h('div', { class: 'gen-pw big' });
    const info = h('div', { class: 'small muted' });
    const make = async () => { const r = await P.api('pw_generate', { length: +len.value, symbols: sym.checked }); out.textContent = r.password; info.textContent = '強度：' + LV[r.strength]; };
    await make();
    UI.dialog({ title: '🎲 產生強密碼', body: h('div', { class: 'form' }, h('div', { class: 'row-flex' }, '長度', len, h('label', { class: 'small' }, sym, ' 包含符號'), h('button', { class: 'small', onclick: make }, '重新產生')), out, info),
      buttons: [{ text: '關閉' }, { text: '複製', onclick: () => { Jobs.copy(out.textContent); return false; } }, { text: '存到密碼庫', cls: 'primary', onclick: async () => { await P.api('pw_save', { password: out.textContent, label: '產生的密碼', category: '一般' }); UI.toast('已存到密碼庫', 'ok'); App.go('vault'); } }] });
  }

  async function exportPw() {
    const p1 = h('input', { type: 'password', placeholder: '設定匯出檔的密碼（至少 6 個字）' });
    const p2 = h('input', { type: 'password', placeholder: '再輸入一次' });
    const onlySel = h('input', { type: 'checkbox', checked: st.sel.size > 0, disabled: !st.sel.size });
    UI.dialog({ title: '📤 加密匯出密碼庫', body: h('div', { class: 'form' }, h('p', { class: 'hint small' }, '匯出成 .zcpw 加密檔，帶到另一台電腦的「資料助秘壓縮管理」匯入。沒有這組密碼就打不開。'), p1, p2, h('label', { class: 'small' }, onlySel, ' 只匯出勾選的 ' + st.sel.size + ' 個')),
      buttons: [{ text: '取消' }, { text: '匯出', cls: 'primary', onclick: async () => {
        if (p1.value.length < 6) { UI.toast('密碼至少 6 個字', 'err'); return false; }
        if (p1.value !== p2.value) { UI.toast('兩次密碼不一樣', 'err'); return false; }
        try { const r = await P.api('pw_export', { password: p1.value, ids: onlySel.checked ? Array.from(st.sel) : null }); UI.toast('已匯出 ' + r.count + ' 個到 ' + r.path, 'ok'); } catch (e) { UI.toast(e.message, 'err'); return false; }
      } }] });
  }

  async function importPw() {
    const f = await P.pickFiles('zcpw', false);
    if (!f.length) return;
    const pw = await UI.prompt('請輸入匯出檔的密碼', '', '匯入 ' + F.base(f[0]));
    if (!pw) return;
    try { const r = await P.api('pw_import', { path: f[0], password: pw }); UI.toast('匯入完成：共 ' + r.total + ' 個，新增 ' + r.added + ' 個（重複的已略過）', 'ok'); App.go('vault'); } catch (e) { UI.toast(e.message, 'err'); }
  }

  App.register('vault', page);
})(window);
