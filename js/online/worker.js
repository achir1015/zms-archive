/* 線上版／手機版的壓縮引擎（在背景執行緒跑，不會卡住畫面）。
 * 引擎是 7-Zip 編譯成 WebAssembly（vendor/7z，7z-wasm，GNU LGPL＋unRAR 限制），檔案只在這台裝置的記憶體裡處理，不會上傳。
 * 每個工作用一份新的虛擬磁碟：放入檔案 → 執行 7-Zip 指令 → 取回輸出。 */
/* global SevenZip */
'use strict';
importScripts('../../vendor/7z/7zz.umd.js');

let compiled = null;      // 已編譯的 WebAssembly 模組（只編譯一次）

async function wasmModule() {
  if (!compiled) {
    const r = await fetch('../../vendor/7z/7zz.wasm');
    if (!r.ok) throw new Error('壓縮引擎下載失敗（' + r.status + '）');
    compiled = await WebAssembly.compile(await r.arrayBuffer());
  }
  return compiled;
}

function mkdirs(FS, path) {
  const parts = path.split('/').filter(Boolean);
  let cur = '';
  for (const p of parts) {
    cur += '/' + p;
    try { FS.mkdir(cur); } catch (e) { /* 已存在 */ }
  }
}

function walk(FS, dir, base, out) {
  for (const n of FS.readdir(dir)) {
    if (n === '.' || n === '..') continue;
    const full = dir + '/' + n;
    const rel = base ? base + '/' + n : n;
    const st = FS.stat(full);
    if (FS.isDir(st.mode)) { out.push({ path: rel, dir: true }); walk(FS, full, rel, out); }
    else out.push({ path: rel, data: FS.readFile(full), mtime: st.mtime ? +st.mtime : 0 });
  }
  return out;
}

/**
 * msg：{ id, files:[{path, data(Uint8Array)}], args:[...], collect: 'dir:/x' | ['/out.zip', ...] | 'glob:/out.' }
 */
async function run(msg) {
  const mod = await wasmModule();
  const lines = [];
  const M = await SevenZip({
    print: (s) => lines.push(s),
    printErr: (s) => lines.push('!' + s),
    instantiateWasm: (imports, ok) => { WebAssembly.instantiate(mod, imports).then((inst) => ok(inst, mod)); return {}; },
  });
  const FS = M.FS;
  for (const f of msg.files || []) {
    const p = '/' + f.path.replace(/^\/+/, '');
    mkdirs(FS, p.slice(0, p.lastIndexOf('/')));
    if (f.dir) mkdirs(FS, p);
    else FS.writeFile(p, f.data);
  }
  for (const d of msg.dirs || []) mkdirs(FS, d);
  if (msg.cwd) { mkdirs(FS, msg.cwd); FS.chdir(msg.cwd); }
  let code = 0;
  try {
    code = M.callMain(msg.args);
  } catch (e) {
    if (e && typeof e.status === 'number') code = e.status;
    else { lines.push('!' + (e && e.message ? e.message : String(e))); code = 99; }
  }
  const out = [];
  const transfer = [];
  const c = msg.collect;
  if (typeof c === 'string' && c.startsWith('dir:')) {
    const dir = c.slice(4);
    try { walk(FS, dir, '', out); } catch (e) { /* 沒有輸出 */ }
  } else if (typeof c === 'string' && c.startsWith('glob:')) {
    const pre = c.slice(5);
    const d = pre.slice(0, pre.lastIndexOf('/')) || '/';
    const stem = pre.slice(pre.lastIndexOf('/') + 1);
    for (const n of FS.readdir(d)) {
      if (n.startsWith(stem)) out.push({ path: n, data: FS.readFile((d === '/' ? '' : d) + '/' + n) });
    }
  }
  for (const f of out) if (f.data) transfer.push(f.data.buffer);
  return { code, lines, files: out, transfer };
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  try {
    const r = await run(msg);
    self.postMessage({ id: msg.id, ok: true, code: r.code, lines: r.lines, files: r.files }, r.transfer);
  } catch (e) {
    self.postMessage({ id: msg.id, ok: false, error: e && e.message ? e.message : String(e) });
  }
};
