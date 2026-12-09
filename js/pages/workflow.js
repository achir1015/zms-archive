/* 工作流程：篩選、解壓縮、掃毒、壓縮、轉換…存成流程；手動、資料夾有新檔案、或定時自動執行；每一步的結果都看得到。 */
(function (global) {
  'use strict';
  const { h } = UI;
  const P = Platform;
  const ST = {
    filter: ['🔎 篩選', '只留下符合條件的檔案'], extract: ['📤 解壓縮', '解開壓縮檔（自動試密碼庫）'], scan: ['🛡️ 病毒掃描', '有問題就停在這一步'],
    compress: ['🗜️ 壓縮', '每個各自壓縮，或合併成一個'], convert: ['🔄 格式轉換', '例如 RAR 轉成 7Z'], test: ['🩺 檢查完整性', '確認壓縮檔可以正確解開'],
    move: ['📦 搬移／複製', '把結果放到指定資料夾'], delete_source: ['🗑️ 刪除原始檔', '前面全部成功才刪'],
  };
  const DAYS = ['一', '二', '三', '四', '五', '六', '日'];
  let data = null, cur = null, runsFor = null;

  const page = {
    async render(main) {
      data = await P.get('workflows');
      const list = h('div', { class: 'card' }), side = h('div', { class: 'card' });
      main.append(h('div', { class: 'grid2 wf' }, list, side));
      paintList(list, side);
      if (cur) paintEdit(side); else if (runsFor) paintRuns(side, runsFor); else side.append(h('h2', {}, '說明'), help());
      clearInterval(page._t);
      page._t = setInterval(async () => {
        if (App.curName !== 'workflow') { clearInterval(page._t); return; }
        if (runsFor && !cur) { try { data = await P.get('workflows'); if (cur || !runsFor) return; paintList(list, side); paintRuns(side, runsFor); } catch (e) { /* 略過 */ } }
      }, 3000);
    },
    leave() { clearInterval(page._t); },
  };

  function help() {
    return h('div', { class: 'hint' },
      h('p', {}, '工作流程就是把常做的整理動作存起來，例如：'),
      h('ul', {}, h('li', {}, '「收件匣」資料夾有新的壓縮檔 → 自動解壓縮 → 掃毒 → 搬到「整理後」'),
        h('li', {}, '每天晚上 11 點 → 把「報表」資料夾超過 30 天的檔案壓成 7Z 加密備份 → 刪除原始檔'),
        h('li', {}, '下載資料夾的 RAR → 轉成 ZIP 方便同事打開')),
      h('p', {}, '觸發方式：手動按「執行」、監看資料夾（檔案複製完成才開始）、或排定時間。每次執行都會記錄每一步成功幾個、哪個失敗、為什麼。'));
  }

  function trigText(t) {
    t = t || {};
    if (t.type === 'watch') return '👀 監看資料夾（每 ' + (t.interval || 30) + ' 秒）';
    if (t.type === 'schedule') return t.every ? '⏰ 每 ' + t.every + ' 分鐘' : '⏰ 每週' + (t.days && t.days.length < 7 ? t.days.map((d) => DAYS[d]).join('、') : '每天') + ' ' + (t.at || '');
    return '👆 手動執行';
  }

  function paintList(el, side) {
    el.innerHTML = '';
    el.append(h('div', { class: 'row-flex' }, h('h2', { class: 'grow', style: { margin: 0 } }, '⚡ 工作流程'),
      data.can_edit ? h('button', { class: 'primary', onclick: () => { cur = { name: '', source: '', steps: [{ type: 'extract', mode: 'smart' }, { type: 'scan' }], trigger: { type: 'manual' }, enabled: true }; runsFor = null; paintEdit(side); } }, '➕ 新增流程') : null));
    if (!data.rows.length) { el.append(h('div', { class: 'empty' }, '還沒有工作流程。按「新增流程」，或到「系統 → 虛擬範例」建立兩個範例流程。')); return; }
    data.rows.forEach((w) => el.append(h('div', { class: 'wf-item' + ((cur && cur.id === w.id) || runsFor === w.id ? ' on' : '') },
      h('div', { class: 'row-flex' }, h('b', { class: 'grow' }, w.name, w.enabled ? '' : h('span', { class: 'pill' }, '停用')), w.running ? h('span', { class: 'pill run' }, '執行中…') : w.last_status ? F.pill(w.last_status) : null),
      h('div', { class: 'small muted' }, trigText(w.trigger), '　', w.source ? '📁 ' + w.source : ''),
      h('div', { class: 'steps-mini' }, w.steps.map((s, i) => h('span', {}, (i ? '→ ' : '') + (ST[s.type] || [s.type])[0]))),
      h('div', { class: 'row-flex' },
        h('span', { class: 'small muted grow' }, w.last_run ? '上次：' + w.last_run : '還沒執行過'),
        h('button', { class: 'small primary', disabled: w.running, onclick: async () => { try { await P.api('workflow_run', { id: w.id }); UI.toast('開始執行「' + w.name + '」', 'ok'); runsFor = w.id; cur = null; setTimeout(() => App.go('workflow'), 600); } catch (e) { UI.toast(e.message, 'err'); } } }, '▶ 執行'),
        h('button', { class: 'small', onclick: () => { runsFor = w.id; cur = null; App.go('workflow'); } }, '📜 執行紀錄'),
        data.can_edit ? h('button', { class: 'small', onclick: () => { cur = JSON.parse(JSON.stringify(w)); runsFor = null; App.go('workflow'); } }, '✏️ 編輯') : null))));
  }

  // ------------------------------------------------------------------ 編輯
  function paintEdit(el) {
    el.innerHTML = '';
    const w = cur;
    const name = h('input', { value: w.name, placeholder: '例如：收件匣自動整理', oninput: (e) => { w.name = e.target.value; } });
    const src = h('input', { value: w.source, placeholder: '要處理的資料夾', oninput: (e) => { w.source = e.target.value; } });
    el.append(h('h2', {}, w.id ? '✏️ 編輯流程' : '➕ 新增流程'),
      h('div', { class: 'form' },
        h('label', {}, '名稱', name),
        h('label', {}, '來源資料夾', h('div', { class: 'row-flex' }, src, h('button', { class: 'small', onclick: async () => { const d = await P.pickFolder(w.source); if (d) { w.source = d; src.value = d; } } }, '選擇'))),
        trigEditor(w)));
    el.append(h('h3', {}, '步驟（由上往下依序執行，上一步的結果交給下一步）'));
    const steps = h('div', { class: 'steps-edit' });
    w.steps.forEach((s, i) => steps.append(h('div', { class: 'step' },
      h('div', { class: 'row-flex' }, h('span', { class: 'step-n' }, i + 1),
        h('select', { onchange: (e) => { w.steps[i] = { type: e.target.value }; paintEdit(el); } }, Object.entries(ST).map(([k, v]) => h('option', { value: k, selected: k === s.type }, v[0]))),
        h('span', { class: 'hint small grow' }, (ST[s.type] || ['', ''])[1]),
        h('button', { class: 'small', disabled: !i, onclick: () => { [w.steps[i - 1], w.steps[i]] = [w.steps[i], w.steps[i - 1]]; paintEdit(el); } }, '▲'),
        h('button', { class: 'small', disabled: i === w.steps.length - 1, onclick: () => { [w.steps[i + 1], w.steps[i]] = [w.steps[i], w.steps[i + 1]]; paintEdit(el); } }, '▼'),
        h('button', { class: 'small', onclick: () => { w.steps.splice(i, 1); paintEdit(el); } }, '✕')),
      stepParams(s))));
    el.append(steps, h('div', { class: 'row-flex' }, h('span', { class: 'small' }, '加入步驟：'), Object.entries(ST).map(([k, v]) => h('button', { class: 'small', onclick: () => { w.steps.push({ type: k }); paintEdit(el); } }, v[0]))));
    el.append(h('div', { class: 'row-flex', style: { marginTop: '14px' } },
      h('label', { class: 'small grow' }, h('input', { type: 'checkbox', checked: w.enabled, onchange: (e) => { w.enabled = e.target.checked; } }), ' 啟用（自動觸發）'),
      w.id ? h('button', { onclick: async () => { if (!(await UI.confirm('刪除工作流程「' + w.name + '」和它的執行紀錄？', '刪除'))) return; await P.api('workflow_delete', { id: w.id }); cur = null; App.go('workflow'); } }, '🗑️ 刪除') : null,
      h('button', { onclick: () => { cur = null; App.go('workflow'); } }, '取消'),
      h('button', { class: 'primary', onclick: save }, '💾 儲存')));
  }

  function trigEditor(w) {
    const t = w.trigger = w.trigger || { type: 'manual' };
    const box = h('div', { class: 'cfg-panel' });
    const paint = () => {
      box.innerHTML = '';
      const typ = h('select', { onchange: (e) => { t.type = e.target.value; paint(); } }, [['manual', '👆 手動執行'], ['watch', '👀 資料夾有新檔案時'], ['schedule', '⏰ 排定時間']].map(([k, v]) => h('option', { value: k, selected: t.type === k }, v)));
      box.append(h('label', {}, '觸發方式', typ));
      if (t.type === 'watch') box.append(h('div', { class: 'row-flex small' }, '每', h('input', { type: 'number', min: 10, value: t.interval || 30, style: { width: '70px' }, oninput: (e) => { t.interval = +e.target.value; } }), '秒檢查一次（檔案大小與時間連續兩次不變，表示複製完成才處理）'));
      if (t.type === 'schedule') {
        const mode = t.every ? 'every' : 'at';
        box.append(h('div', { class: 'row-flex small' },
          h('label', {}, h('input', { type: 'radio', name: 'sm', checked: mode === 'every', onchange: () => { t.every = t.every || 60; delete t.at; paint(); } }), ' 每隔'),
          h('input', { type: 'number', min: 1, value: t.every || 60, disabled: mode !== 'every', style: { width: '70px' }, oninput: (e) => { t.every = +e.target.value; } }), '分鐘',
          h('label', {}, h('input', { type: 'radio', name: 'sm', checked: mode === 'at', onchange: () => { delete t.every; t.at = t.at || '23:00'; paint(); } }), ' 每天'),
          h('input', { type: 'time', value: t.at || '23:00', disabled: mode !== 'at', oninput: (e) => { t.at = e.target.value; } })));
        if (mode === 'at') {
          const days = t.days || [0, 1, 2, 3, 4, 5, 6];
          box.append(h('div', { class: 'row-flex small' }, '星期', DAYS.map((d, i) => h('label', {}, h('input', { type: 'checkbox', checked: days.includes(i), onchange: (e) => { t.days = e.target.checked ? days.concat(i).sort() : days.filter((x) => x !== i); } }), d))));
        }
        box.append(h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: t.only_new !== false, onchange: (e) => { t.only_new = e.target.checked; } }), ' 只處理上次之後新增或變更的檔案'));
      }
      if (t.type !== 'manual') box.append(h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: !!t.recursive, onchange: (e) => { t.recursive = e.target.checked; } }), ' 包含子資料夾'));
    };
    paint();
    return box;
  }

  function stepParams(s) {
    const txt = (k, label, ph) => h('label', { class: 'small' }, label, h('input', { value: s[k] || '', placeholder: ph || '', oninput: (e) => { s[k] = e.target.value; } }));
    const num = (k, label) => h('label', { class: 'small' }, label, h('input', { type: 'number', value: s[k] || '', style: { width: '90px' }, oninput: (e) => { s[k] = e.target.value; } }));
    const chk = (k, label) => h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: !!s[k], onchange: (e) => { s[k] = e.target.checked; } }), ' ' + label);
    const folder = (k, label, ph) => {
      const inp = h('input', { value: s[k] || '', placeholder: ph || '', oninput: (e) => { s[k] = e.target.value; } });
      return h('label', { class: 'small' }, label, h('div', { class: 'row-flex' }, inp, h('button', { class: 'small', onclick: async () => { const d = await P.pickFolder(s[k]); if (d) { s[k] = d; inp.value = d; } } }, '選擇')));
    };
    const sel = (k, label, opts, def) => { const x = h('select', { onchange: (e) => { s[k] = e.target.value; } }, opts.map(([v, t]) => h('option', { value: v }, t))); x.value = s[k] || def; s[k] = x.value; return h('label', { class: 'small' }, label, x); };
    const fmts = ((App.engines || {}).formats || []).filter((f) => f.create).map((f) => [f.id, f.name]);
    const levels = Object.entries((App.engines || {}).levels || {});
    switch (s.type) {
      case 'filter': return h('div', { class: 'params' }, txt('include', '包含（萬用字元，逗號分隔）', '*.zip, *.rar, 報表*'), txt('exclude', '排除', '*.tmp, ~*'), num('min_kb', '最小 KB'), num('max_kb', '最大 KB'), num('days', '最近幾天內修改'), chk('archives_only', '只留壓縮檔'));
      case 'extract': return h('div', { class: 'params' }, sel('mode', '解壓縮方式', [['smart', '智慧解壓縮'], ['folder', '同名資料夾'], ['here', '解在旁邊'], ['custom_sub', '指定資料夾（各建子資料夾）']], 'smart'), folder('dest', '指定資料夾', '方式選「指定資料夾」時使用'), txt('password', '密碼（空白＝試密碼庫）'));
      case 'scan': return h('div', { class: 'params' }, chk('quarantine', '發現病毒時自動移到隔離區'));
      case 'compress': return h('div', { class: 'params' }, sel('fmt', '格式', fmts, 'zip'), sel('level', '等級', levels, '5'), txt('password', '密碼（空白＝不加密）'), chk('gen_password', '每個自動產生新密碼（存到密碼庫）'), chk('encrypt_names', '加密檔名（7Z）'), chk('merge', '全部合併成一個壓縮檔'), txt('name', '合併時的檔名'), folder('dest', '輸出資料夾', '空白＝原檔旁邊'), txt('prefix', '檔名前置文字', '例如 備份_'));
      case 'convert': return h('div', { class: 'params' }, sel('fmt', '轉成', fmts, '7z'), sel('level', '等級', levels, '5'), chk('keep_password', '沿用原本的密碼'), folder('dest', '輸出資料夾', '空白＝原檔旁邊'));
      case 'move': return h('div', { class: 'params' }, folder('dest', '目的資料夾'), chk('copy', '複製（保留原處）'));
      case 'delete_source': return h('div', { class: 'params hint small' }, '只有在前面每一步都沒有失敗時，才會刪除來源資料夾裡被處理的原始檔（含分卷）。');
      default: return null;
    }
  }

  async function save() {
    const w = cur;
    for (const s of w.steps) if (s.type === 'move' && !s.dest) { UI.toast('「搬移／複製」步驟要選目的資料夾', 'err'); return; }
    if (w.trigger.type !== 'manual' && !w.source) { UI.toast('自動觸發需要設定來源資料夾', 'err'); return; }
    try { const r = await P.api('workflow_save', w); UI.toast('已儲存', 'ok'); cur = null; runsFor = r.id; App.go('workflow'); } catch (e) { UI.toast(e.message, 'err'); }
  }

  // ------------------------------------------------------------------ 執行紀錄
  async function paintRuns(el, wid) {
    const w = data.rows.find((x) => x.id === wid);
    const runs = await P.get('workflow_runs', { id: wid });
    if (cur || runsFor !== wid) return;               // 等資料時使用者已經按了編輯或別的流程
    el.innerHTML = '';
    el.append(h('div', { class: 'row-flex' }, h('h2', { class: 'grow', style: { margin: 0 } }, '📜 ' + (w ? w.name : '') + ' 執行紀錄'), h('button', { class: 'small', onclick: () => { runsFor = null; App.go('workflow'); } }, '關閉')));
    if (!runs.length) { el.append(h('div', { class: 'empty' }, '還沒有執行過')); return; }
    runs.forEach((r, idx) => {
      const det = h('details', { class: 'run', open: idx === 0 },
        h('summary', {}, F.pill(r.status), ' ', r.started_at, r.ended_at ? '～' + r.ended_at : '', '　', h('span', { class: 'muted small' }, r.reason)));
      const log = h('div', { class: 'runlog' });
      (r.log || []).forEach((s) => {
        log.append(h('div', { class: 'rl-step' + (s.failed && s.failed.length ? ' bad' : '') },
          h('div', { class: 'row-flex' }, h('b', { class: 'grow' }, s.title), h('span', { class: 'small' }, '✅ ' + s.ok + (s.failed && s.failed.length ? '　❌ ' + s.failed.length : '')), h('span', { class: 'muted small' }, s.seconds ? '　' + s.seconds + ' 秒' : '')),
          s.note ? h('div', { class: 'small muted' }, s.note) : null,
          s.failed && s.failed.length ? h('ul', { class: 'small' }, s.failed.slice(0, 30).map((f) => h('li', {}, h('code', {}, F.base(f.item) || '（整個步驟）'), '：' + f.error))) : null,
          s.outputs && s.outputs.length ? h('details', { class: 'small' }, h('summary', {}, '產出 ' + s.outputs.length + ' 項'), h('ul', {}, s.outputs.slice(0, 50).map((o) => h('li', {}, h('a', { onclick: () => P.reveal(o) }, o))))) : null));
      });
      det.append(log);
      el.append(det);
    });
  }

  App.register('workflow', page);
})(window);
