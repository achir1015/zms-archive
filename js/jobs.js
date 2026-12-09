/* 任務清單元件：即時進度、需要處理的任務（輸入密碼、掃毒擋下、發現病毒）、結果就近展開。任務中心與首頁共用。 */
(function (global) {
  'use strict';
  const { h } = global.UI;
  const P = global.Platform;
  const UI = global.UI;
  const KIND_IC = { extract: '📤', compress: '🗜️', convert: '🔄', test: '🩺', repair: '🛠️', scan: '🛡️', special: '🎞️' };

  const J = { list: [], mounts: new Set(), open: new Set() };

  J.feed = function (list) {
    J.list = list || [];
    for (const m of Array.from(J.mounts)) {
      if (!document.body.contains(m.el)) { J.mounts.delete(m); continue; }
      J.paint(m);
    }
  };
  J.refresh = async function () { try { J.feed(await P.get('jobs')); } catch (e) { /* 略過 */ } };

  /** 掛一個任務清單到 el；opts.limit 最多幾個、opts.filter(job) */
  J.mount = function (el, opts = {}) {
    const m = { el, opts };
    J.mounts.add(m);
    J.paint(m);
    J.refresh();
    return m;
  };

  J.paint = function (m) {
    let list = J.list.slice();
    if (m.opts.filter) list = list.filter(m.opts.filter);
    if (m.opts.limit) list = list.slice(0, m.opts.limit);
    const el = m.el;
    // 有輸入框正在打字時不要重畫（避免打到一半被清掉）
    if (el.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') {
      list.forEach((j) => { const card = el.querySelector('[data-job="' + j.id + '"]'); if (card) updateProgress(card, j); });
      return;
    }
    const sig = JSON.stringify(list.map((j) => [j.id, j.status, j.message, J.open.has(j.id)]));
    if (el._sig === sig) { list.forEach((j) => { const card = el.querySelector('[data-job="' + j.id + '"]'); if (card) updateProgress(card, j); }); return; }
    el._sig = sig;
    el.innerHTML = '';
    if (!list.length) { el.append(h('div', { class: 'empty' }, m.opts.empty || '目前沒有任務')); return; }
    list.forEach((j) => el.append(card(j)));
  };

  function updateProgress(card, j) {
    const bar = card.querySelector('.prog-bar i');
    if (bar) bar.style.width = (j.total ? F.pct(j.done, j.total) : 15) + '%';
    const cur = card.querySelector('.cur');
    if (cur) cur.textContent = (j.total ? F.pct(j.done, j.total) + '%　' : '') + (j.current || j.message || '');
  }

  function card(j) {
    const need = ['need_password', 'blocked', 'infected'].includes(j.status);
    const c = h('div', { class: 'job' + (need ? ' need' : j.status === 'failed' ? ' bad' : j.status === 'done' ? ' ok' : ''), 'data-job': j.id });
    const running = j.status === 'running' || j.status === 'queued';
    const head = h('div', { class: 'job-head' },
      h('span', { style: { fontSize: '22px' } }, KIND_IC[j.kind] || '📦'),
      h('div', { class: 't' }, h('b', { title: j.title }, j.title), h('small', {}, j.kind_name + '　' + j.created + (j.seconds != null ? '　' + j.seconds + ' 秒' : ''))),
      F.pill(j.status),
      running ? h('button', { class: 'small', onclick: () => P.api('job_cancel', { id: j.id }).then(J.refresh) }, '取消') : null,
      h('button', { class: 'small', title: '更多', onclick: (e) => more(e.currentTarget, j) }, '…'),
      !running ? h('button', { class: 'small', onclick: () => { J.open.has(j.id) ? J.open.delete(j.id) : J.open.add(j.id); J.refresh(); } }, J.open.has(j.id) || need ? '收合' : '展開') : null);
    c.append(head);
    if (running) {
      c.append(h('div', { class: 'prog-bar thin', style: { marginTop: '8px' } }, h('i', { style: { width: (j.total ? F.pct(j.done, j.total) : 15) + '%' } })),
        h('div', { class: 'small muted cur', style: { marginTop: '4px', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' } }, (j.total ? F.pct(j.done, j.total) + '%　' : '') + (j.current || j.message)));
      return c;
    }
    c.append(h('div', { class: 'small', style: { marginTop: '6px' } }, j.message));
    if (need || J.open.has(j.id)) c.append(detail(j));
    return c;
  }

  function scanLine(label, s) {
    if (!s) return null;
    const engines = (s.results || []).map((r) => r.engine + '：' + r.message).join('；');
    return h('div', {}, h('b', {}, label + '：'), F.pill(s.status), ' ', h('span', { class: 'muted small' }, engines));
  }
  function threatList(s) {
    if (!s) return null;
    const items = (s.threats || []).map((t) => h('li', {}, h('b', { style: { color: '#b91c1c' } }, t.name), '　', h('code', {}, t.file || ''), h('span', { class: 'muted small' }, '（' + t.engine + '）')));
    const warns = (s.warnings || []).slice(0, 30).map((t) => h('li', {}, h('span', { style: { color: '#92400e' } }, '可疑：' + t.name), '　', h('code', {}, t.file || '')));
    return items.length || warns.length ? h('ul', {}, items, warns) : null;
  }

  function detail(j) {
    const r = j.result || {};
    const d = h('div', { class: 'detail' });
    const add = (...xs) => d.append(...xs.flat().filter((x) => x != null && x !== false));
    if (j.status === 'need_password') {
      const inp = h('input', { type: 'password', placeholder: '輸入壓縮檔密碼' });
      const go = async () => {
        if (!inp.value) return;
        try { await P.api('job_retry', { id: j.id, patch: { password: inp.value } }); UI.toast('用新密碼重新執行', 'ok'); J.refresh(); } catch (e) { UI.toast(e.message, 'err'); }
      };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      add(h('div', {}, r.wrong ? '❌ 密碼不正確。' : '🔒 這個壓縮檔有密碼' + (r.tried ? '，密碼庫裡的 ' + r.tried + ' 個密碼都試過了' : '') + '。'),
        h('div', { class: 'pwbox' }, inp, h('button', { class: 'primary', onclick: go }, '用這個密碼解開'),
          h('span', { class: 'hint small' }, '解開成功後，密碼會自動收錄到密碼庫（分類「自動收錄」）')));
      setTimeout(() => inp.focus(), 50);
      return d;
    }
    if (j.status === 'blocked') {
      const s = r.scan_before || r.scan_after;
      add(h('div', {}, '🛑 ', h('b', {}, j.message)), threatList(s),
        h('div', { class: 'acts' },
          j.kind === 'extract' || j.kind === 'convert' ? h('button', { class: 'primary', onclick: () => decide(j, 'delete_source', '刪除這個有問題的壓縮檔？') }, '🗑️ 刪除這個壓縮檔') : null,
          P.can('ARC', 2) && !r.av_locked ? h('button', { onclick: async () => { if (await UI.confirm('確定要略過病毒掃描、強制繼續嗎？只有在確定是誤判時才這樣做。', '強制繼續')) retry(j, { force: true }); } }, '⚠️ 我確定是誤判，強制繼續') : null,
          h('button', { onclick: () => P.api('job_remove', { id: j.id }).then(J.refresh) }, '不處理，從清單移除')));
      return d;
    }
    if (j.status === 'infected') {
      const s = r.scan_after || r.scan;
      add(h('div', {}, '☣️ ', h('b', {}, j.message)), threatList(s),
        r.dest ? h('div', { class: 'small' }, '解壓縮位置：', h('code', {}, r.dest)) : null,
        h('div', { class: 'acts' },
          h('button', { class: 'primary', onclick: () => decide(j, 'delete') }, '🗑️ 刪除受感染的檔案（建議）'),
          r.dest ? h('button', { onclick: () => decide(j, 'delete_all', '刪除這次解壓縮出來的全部檔案？') }, '刪除全部解壓縮出來的檔案') : null,
          h('button', { onclick: () => decide(j, 'quarantine') }, '🔒 移到隔離區'),
          P.can('SCAN', 2) ? h('button', { onclick: async () => { if (await UI.confirm('確定保留可能有病毒的檔案？', '保留')) decide(j, 'keep'); } }, '保留（誤判）') : null));
      return d;
    }
    if (r.generated_password) add(h('div', {}, '🔑 自動產生的密碼：', h('span', { class: 'gen-pw' }, r.generated_password), ' ',
      h('button', { class: 'small', onclick: () => copy(r.generated_password) }, '複製'), h('span', { class: 'hint small' }, r.saved_password ? '　已存到密碼庫' : '')));
    const out = r.dest || (r.files && r.files[0]) || r.out;
    if (out) add(h('div', {}, '📍 ', h('code', {}, out), ' ', h('button', { class: 'small', onclick: () => P.reveal(out) }, '在檔案總管顯示')));
    if (r.password_from) add(h('div', {}, '🔓 密碼來源：' + r.password_from + (r.saved_password ? '（已自動收錄到密碼庫）' : '')));
    if (r.files && r.files.length > 1 && j.kind === 'compress') add(h('div', {}, '分卷：' + r.files.map(F.base).join('、')));
    add(scanLine(j.kind === 'compress' ? '壓縮前掃毒' : '解壓縮前掃毒', r.scan_before), scanLine('解壓縮後掃毒', r.scan_after), scanLine('掃描結果', r.scan));
    if (r.scan_note) add(h('div', { class: 'muted small' }, 'ℹ️ ' + r.scan_note));
    if (r.action_note) add(h('div', {}, '✅ ' + r.action_note));
    const errs = r.errors || r.bad || [];
    if (errs.length) add(h('div', { style: { marginTop: '6px' } }, h('b', {}, '有問題的檔案：'), h('ul', {}, errs.slice(0, 50).map((e) => h('li', {}, h('code', {}, e.name), '：' + e.error)))));
    if ((r.damaged && j.kind === 'test') || (j.status === 'failed' && j.kind === 'extract' && /損壞|修復/.test(j.message || ''))) add(h('div', { class: 'acts' }, h('button', { class: 'primary', onclick: async () => { await P.api('job_submit', { kind: 'repair', spec: { src: j.spec.src } }); J.refresh(); } }, '🛠️ 修復取回完整的檔案')));
    if (j.kind === 'special' && r.batch) add(h('div', { class: 'acts' }, h('button', { onclick: () => global.App.go('special', { batch: r.batch }) }, '查看每個檔案的結果')));
    if (j.status === 'failed' || j.status === 'cancelled') add(h('div', { class: 'acts' }, h('button', { class: 'primary', onclick: () => retry(j, {}) }, '🔁 重試')));
    return d;
  }

  async function decide(j, action, ask) {
    if (ask && !(await UI.confirm(ask, '確定'))) return;
    try { const r = await P.api('job_decide', { id: j.id, action }); UI.toast(r.note, 'ok'); J.refresh(); } catch (e) { UI.toast(e.message, 'err'); }
  }
  async function retry(j, patch) {
    try { await P.api('job_retry', { id: j.id, patch }); J.refresh(); } catch (e) { UI.toast(e.message, 'err'); }
  }
  function copy(text) {
    navigator.clipboard.writeText(text).then(() => UI.toast('已複製', 'ok'), () => UI.prompt('請手動複製：', text));
  }
  J.copy = copy;

  function more(btn, j) {
    const r = j.result || {};
    const out = r.dest || (r.files && r.files[0]) || r.out;
    const src = (j.spec && (j.spec.src || (j.spec.sources || [])[0] || (j.spec.paths || [])[0])) || '';
    UI.menu(btn, [
      { text: '📂 開啟輸出資料夾', hidden: !out, run: () => P.openPath(r.dest || F.dir(out)) },
      { text: '📍 在檔案總管顯示結果', hidden: !out, run: () => P.reveal(out) },
      { text: '📋 複製結果路徑', hidden: !out, run: () => copy(out) },
      { text: '📍 在檔案總管顯示來源', hidden: !src, run: () => P.reveal(src) },
      { text: '📂 在壓縮包瀏覽開啟', hidden: !(j.kind === 'compress' && out) && !(j.kind === 'extract'), run: () => global.App.go('browse', { path: j.kind === 'compress' ? out : src }) },
      null,
      { text: '🔁 用相同設定重新執行', hidden: ['queued', 'running'].includes(j.status), run: () => retry(j, {}) },
      { text: '🧹 從清單移除', hidden: ['queued', 'running'].includes(j.status), run: () => P.api('job_remove', { id: j.id }).then(J.refresh) },
    ]);
  }

  global.Jobs = J;
})(window);
