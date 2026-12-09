/* 防毒中心：掃毒引擎狀態、公司掃毒政策、手動掃描、掃描紀錄、隔離區、KicomAV 病毒碼更新、EICAR 測試。 */
(function (global) {
  'use strict';
  const { h } = UI;
  const P = Platform;
  const PHASE = { before_compress: '壓縮前', before_extract: '解壓縮前', after_extract: '解壓縮後', manual: '手動掃描' };
  const ACT = { deleted: '已刪除', quarantined: '已隔離', kept: '保留', blocked: '已擋下' };
  const st = { paths: [], logFilter: '' };

  const page = {
    async render(main) {
      const s = await P.get('scan_status');
      const a = h('div', { class: 'card' }), b = h('div', { class: 'card' });
      main.append(h('div', { class: 'grid2' }, a, b));
      paintEngines(a, s);
      paintScan(b);
      const logs = h('div', { class: 'card' }), qbox = h('div', { class: 'card' });
      main.append(logs, qbox);
      paintLogs(logs);
      paintQuarantine(qbox);
    },
    onDrop(paths) { paths.forEach((p) => st.paths.includes(p) || st.paths.push(p)); App.go('antivirus'); return true; },
  };

  function paintEngines(el, s) {
    const pol = s.policy;
    const eng = new Set(pol.engines || []);
    const dot = (ok) => h('i', { class: 'dot ' + (ok ? 'ok' : 'warn') });
    const engRow = (k, name, ok, desc) => h('div', { class: 'eng-row' },
      h('label', {}, h('input', { type: 'checkbox', checked: eng.has(k), disabled: !s.can_edit || !ok, onchange: (e) => { e.target.checked ? eng.add(k) : eng.delete(k); savePolicy(); } }), ' ', dot(ok), h('b', {}, name)),
      h('div', { class: 'small muted' }, desc));
    const sw = (k, t, d) => h('label', { class: 'sw' }, h('input', { type: 'checkbox', checked: !!pol[k], disabled: !s.can_edit, onchange: (e) => { pol[k] = e.target.checked; savePolicy(); } }), h('span', {}, h('b', {}, t), h('small', { class: 'muted' }, d)));
    async function savePolicy() {
      try { await P.api('scan_policy', Object.assign({}, pol, { engines: Array.from(eng) })); UI.toast('掃毒政策已儲存（全公司適用）', 'ok'); } catch (e) { UI.toast(e.message, 'err'); }
    }
    const db = s.kicom_db || {};
    el.append(h('h2', {}, '🛡️ 掃毒引擎'),
      engRow('defender', 'Microsoft Defender', s.defender, s.defender ? 'Windows 內建防毒，病毒碼由 Windows Update 自動更新（建議開啟）' : '找不到 Defender（可能被其他防毒軟體取代）'),
      engRow('kicom', 'KicomAV 開源防毒', s.kicom, s.kicom ? '病毒碼 ' + (db.files || 0) + ' 個檔案，更新時間：' + (db.updated || '尚未下載') : '元件未安裝'),
      engRow('builtin', '內建規則', true, 'EICAR 測試碼、偽裝副檔名（照片.jpg.exe）、檔名反轉字元、Office 巨集、文件裡藏程式'),
      s.can_edit && s.kicom ? h('button', { class: 'small', onclick: async (e) => {
        e.currentTarget.disabled = true; UI.toast('下載 KicomAV 病毒碼中…', '');
        try { const r = await P.api('kicom_update'); UI.toast('病毒碼已更新：' + (r.db.files || 0) + ' 個檔案', 'ok'); App.go('antivirus'); } catch (er) { UI.toast(er.message, 'err'); e.currentTarget.disabled = false; }
      } }, '⬇️ 更新 KicomAV 病毒碼') : null,
      h('h3', {}, '公司掃毒政策', s.can_edit ? '' : h('span', { class: 'muted small' }, '（只有防毒中心維護權限的人可以修改）')),
      sw('scan_before_compress', '壓縮前先掃毒', '有病毒或木馬就不壓縮'),
      sw('scan_before_extract', '解壓縮前先掃毒', '掃描壓縮檔本身與包內檔名，有問題就停下來問'),
      sw('scan_after_extract', '解壓縮後再掃一次', '加密包事先看不到內容，解出來後一定要再檢查；發現問題會問要不要刪除'),
      sw('block_suspicious', '可疑檔案也擋下', '例如偽裝副檔名、含巨集的文件；關閉時只提醒不擋'));
  }

  function paintScan(el) {
    el.append(h('h2', {}, '🔍 手動掃描'), h('p', { class: 'hint small' }, '掃描檔案、資料夾或壓縮檔。發現病毒會在任務中心問您要刪除、隔離或保留。'),
      App.pickRow((r) => { r.forEach((p) => st.paths.includes(p) || st.paths.push(p)); App.go('antivirus'); }),
      h('div', { class: 'srclist' }, st.paths.length ? st.paths.map((p, i) => h('div', { class: 'srcitem' }, F.icon(p), h('span', { class: 'grow' }, p), h('button', { class: 'small', onclick: () => { st.paths.splice(i, 1); App.go('antivirus'); } }, '✕'))) : h('div', { class: 'empty' }, '選擇要掃描的項目')),
      h('div', { class: 'row-flex' },
        h('button', { title: '產生一個無害的 EICAR 防毒測試檔（業界標準測試碼），看看偵測與處理流程', onclick: async () => {
          try { const r = await P.api('demo_eicar'); if (r.exists) { st.paths.push(r.path); UI.toast('已產生測試檔：' + F.base(r.path), 'ok'); App.go('antivirus'); } else UI.toast('測試檔被即時防護刪掉了，表示 Defender 正常運作 👍', 'ok'); } catch (e) { UI.toast(e.message, 'err'); }
        } }, '🧪 產生 EICAR 測試檔'),
        h('span', { class: 'grow' }),
        h('button', { class: 'primary', disabled: !st.paths.length, onclick: async () => { await P.api('job_submit', { kind: 'scan', spec: { paths: st.paths } }); st.paths = []; UI.toast('開始掃描', 'ok'); App.go('tasks'); } }, '🛡️ 開始掃描')));
  }

  async function paintLogs(el) {
    el.innerHTML = '';
    const rows = await P.get('scan_logs', { limit: 300, status: st.logFilter });
    el.append(h('div', { class: 'row-flex' }, h('h2', { class: 'grow', style: { margin: 0 } }, '📋 掃描紀錄'),
      [['', '全部'], ['infected', '發現病毒'], ['suspicious', '可疑'], ['clean', '乾淨']].map(([k, t]) => h('button', { class: 'small chip' + (st.logFilter === k ? ' on' : ''), onclick: () => { st.logFilter = k; paintLogs(el); } }, t))));
    if (!rows.length) { el.append(h('div', { class: 'empty' }, '沒有紀錄')); return; }
    const tb = h('table', { class: 'grid' }, h('tr', {}, h('th', {}, '時間'), h('th', {}, '時機'), h('th', {}, '對象'), h('th', {}, '結果'), h('th', {}, '威脅'), h('th', {}, '處理'), h('th', {}, '使用者')));
    rows.forEach((r) => {
      const threats = ((r.detail || {}).threats || []).concat((r.detail || {}).warnings || []);
      tb.append(h('tr', { class: r.status === 'infected' ? 'bad' : '' }, h('td', { class: 'small' }, r.at), h('td', {}, PHASE[r.phase] || r.phase), h('td', { class: 'small', title: r.target }, F.base(r.target) || r.target),
        h('td', {}, F.pill(r.status)), h('td', { class: 'small' }, threats.slice(0, 3).map((t) => t.name).join('、') + (threats.length > 3 ? '…' : '')), h('td', {}, ACT[r.action] || r.action), h('td', { class: 'small' }, r.uid)));
    });
    el.append(h('div', { class: 'tbl-wrap', style: { maxHeight: '45vh' } }, tb));
  }

  async function paintQuarantine(el) {
    el.innerHTML = '';
    let rows = [];
    try { rows = await P.get('quarantine'); } catch (e) { el.append(h('div', { class: 'muted' }, e.message)); return; }
    const sel = new Set();
    el.append(h('h2', {}, '🔒 隔離區'), h('p', { class: 'hint small' }, '隔離的檔案已經加密改寫，不會被執行。確定是誤判才還原。'));
    if (!rows.length) { el.append(h('div', { class: 'empty' }, '隔離區是空的')); return; }
    const tb = h('table', { class: 'grid' }, h('tr', {}, h('th', {}), h('th', {}, '原本位置'), h('th', {}, '大小'), h('th', {}, '隔離時間')));
    rows.forEach((r) => tb.append(h('tr', {}, h('td', {}, h('input', { type: 'checkbox', onchange: (e) => (e.target.checked ? sel.add(r.id) : sel.delete(r.id)) })), h('td', {}, r.original), h('td', { class: 'num' }, F.size(r.size)), h('td', { class: 'small' }, r.at))));
    const act = async (action) => {
      if (!sel.size) { UI.toast('請先勾選', 'err'); return; }
      if (!(await UI.confirm(action === 'restore' ? '還原 ' + sel.size + ' 個檔案到原本位置？請確定是誤判。' : '永久刪除 ' + sel.size + ' 個隔離檔？刪除後無法復原。', action === 'restore' ? '還原' : '永久刪除'))) return;
      try { const r = await P.api('quarantine_act', { ids: Array.from(sel), action }); UI.toast('完成 ' + r.done.length + ' 個', 'ok'); paintQuarantine(el); } catch (e) { UI.toast(e.message, 'err'); }
    };
    el.append(h('div', { class: 'tbl-wrap' }, tb), h('div', { class: 'row-flex', style: { marginTop: '8px' } }, h('span', { class: 'grow' }),
      P.can('SCAN', 2) ? [h('button', { onclick: () => act('restore') }, '還原'), h('button', { class: 'danger', onclick: () => act('delete') }, '永久刪除')] : null));
  }

  App.register('antivirus', page);
})(window);
