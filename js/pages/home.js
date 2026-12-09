/* 首頁：拖放區、快速動作、引擎狀態、最近任務 */
(function (global) {
  'use strict';
  const { h } = UI;
  const P = Platform;

  const page = {
    async render(main) {
      if (!P.desktop) return renderOnline(main);
      let st = {};
      try { st = await P.get('stats'); } catch (e) { /* 略過 */ }
      const e = App.engines || {};
      const drop = h('div', { class: 'drop', id: 'homeDrop' },
        h('div', { class: 'big-ic' }, '🗜️'),
        h('h2', {}, '把檔案或壓縮檔拖到這裡'),
        h('p', { class: 'hint' }, '壓縮檔 → 自動加入「任務中心」準備解壓縮；一般檔案或資料夾 → 前往「壓縮」。全程會先做病毒與木馬檢查。'),
        h('div', { class: 'row-flex', style: { justifyContent: 'center', marginTop: '8px' } },
          h('button', { class: 'primary big', onclick: async () => { const r = await P.pickFiles('archive', true); if (r.length) App.go('tasks', { add: r }); } }, '📤 選擇壓縮檔解壓縮'),
          h('button', { class: 'big', onclick: async () => { const r = await P.pickFiles('any', true); if (r.length) App.go('compress', { sources: r }); } }, '🗜️ 選擇檔案壓縮'),
          h('button', { class: 'big', onclick: async () => { const r = await P.pickFiles('archive', false); if (r.length) App.go('browse', { path: r[0] }); } }, '📂 開啟壓縮包瀏覽')));
      const q = (ic, t, d, fn, func) => (func && !P.can(func, 1) ? null : h('button', { class: 'qbtn', onclick: fn }, h('span', { class: 'ic' }, ic), h('div', {}, h('b', {}, t), h('small', {}, d))));
      const quick = h('div', { class: 'quick-grid' },
        q('🔑', '密碼庫', '常用密碼、自動收錄成功的密碼，加密包自動試', () => App.go('vault'), 'PWD'),
        q('🛡️', '防毒中心', 'Defender＋KicomAV＋內建規則，掃描與隔離區', () => App.go('antivirus'), 'SCAN'),
        q('⚡', '工作流程', '篩選→解壓→掃毒→壓縮，依資料夾變更或時間自動執行', () => App.go('workflow'), 'FLOW'),
        q('🎞️', '特殊壓縮', '批次縮小照片、影片、PDF，失敗可單獨重試', () => App.go('special'), 'SPEC'),
        q('🛠️', '修復取回', '損壞的壓縮檔，救回完整的檔案', () => App.go('toolbox', { tool: 'repair' }), 'ARC'),
        q('🔍', '跨包搜尋', '在很多壓縮檔裡找檔案或文字', () => App.go('toolbox', { tool: 'search' }), 'ARC'),
        q('⚖️', '資料對比', '兩個壓縮檔／資料夾哪裡不一樣', () => App.go('toolbox', { tool: 'compare' }), 'ARC'),
        q('#️⃣', '檔案校驗', 'CRC32、MD5、SHA-256，產生與驗證校驗清單', () => App.go('toolbox', { tool: 'hash' }), 'ARC'));
      const ok = (b, t) => h('span', {}, h('i', { class: 'dot ' + (b ? 'ok' : 'warn') }), t);
      const eng = e.engine ? h('div', { class: 'eng' },
        ok(true, 'Python 壓縮引擎（ZIP／7Z／TAR…）'),
        ok(!!e.engine.bsdtar, 'Windows 內建 bsdtar（RAR／CAB／ISO）'),
        ok(!!e.engine.sevenzip, e.engine.sevenzip ? '7-Zip 引擎（WIM／ARJ／全格式）' : '7-Zip 引擎未設定（WIM／ARJ 需要）'),
        ok(!!e.engine.rar, e.engine.rar ? 'WinRAR（可建立 RAR）' : '建立 RAR 需要 WinRAR'),
        ok(e.scanner && e.scanner.defender, 'Microsoft Defender'),
        ok(e.scanner && e.scanner.kicom, 'KicomAV 病毒碼 ' + ((e.scanner && e.scanner.kicom_db && e.scanner.kicom_db.updated) || '尚未下載')),
        ok(e.shell, e.shell ? '右鍵選單已啟用' : '右鍵選單未啟用（到「系統」開啟）')) : null;
      const kp = (n, t) => h('div', { class: 'kpi' }, h('b', {}, n), h('small', {}, t));
      const jobsBox = h('div');
      main.append(
        h('div', { class: 'grid2' },
          h('div', {}, drop),
          h('div', { class: 'card' }, h('h2', {}, '👋 ' + (P.user ? P.user.name : '') + '，歡迎使用'),
            h('div', { class: 'kpis' }, kp(st.jobs_today || 0, '今天的任務'), kp(st.passwords || 0, '密碼庫密碼'), kp(st.threats || 0, '擋下的威脅'), kp(F.size(st.saved || 0), '特殊壓縮省下')),
            h('h3', {}, '引擎狀態'), eng || h('p', { class: 'muted' }, '讀取中…'))),
        h('div', { class: 'card' }, h('h2', {}, '常用功能'), quick),
        h('div', { class: 'card' }, h('div', { class: 'row-flex' }, h('h2', { class: 'grow', style: { margin: 0 } }, '最近的任務'), h('button', { onclick: () => App.go('tasks') }, '前往任務中心')), h('div', { style: { marginTop: '10px' } }, jobsBox)));
      Jobs.mount(jobsBox, { limit: 5, empty: '還沒有任務。把壓縮檔拖進來試試看，或到「系統 → 虛擬範例」建立練習用的檔案。' });
      const d = drop;
      ['dragenter', 'dragover'].forEach((ev) => d.addEventListener(ev, (x) => { x.preventDefault(); d.classList.add('over'); }));
      ['dragleave', 'drop'].forEach((ev) => d.addEventListener(ev, () => d.classList.remove('over')));
    },
  };

  function renderOnline(main) {
    main.append(h('div', { class: 'hero' }, h('div', {},
      h('h1', {}, '資料助秘壓縮與解壓縮管理'),
      h('p', {}, '目前先完成 Windows 11 電腦版：ZIP、ZIPX、7Z、RAR、TAR 系列、WIM 等格式的壓縮與解壓縮、密碼庫、分卷與損壞包修復、壓縮前後病毒與木馬偵測、工作流程自動化、圖片影片 PDF 特殊壓縮、檔案總管右鍵選單。'),
      h('p', {}, 'MacBook Pro、線上版（瀏覽器直接用）、iPhone／iPad／Android 版會陸續推出。'),
      h('div', { class: 'acts' }, h('button', { class: 'primary big', onclick: () => P.openUrl('https://github.com/achir1015/zms-archive/releases/latest') }, '⬇️ 下載 Windows 版')))));
  }

  App.register('home', page);
})(window);
