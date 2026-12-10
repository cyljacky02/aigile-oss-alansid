// React 網頁第一次打開要下載的程式量（防止頁面、彈窗又被外框直接 import 回第一包）
// 建置到暫存資料夾、讀 Vite 的 manifest，從入口沿著靜態 import 算出一定會下載的 JS（未壓縮與 gzip）；
// 另外算登入後預設首頁（board-pages）與訊息頁要多下載的量。超過上限就列出最大的幾個檔
// 調整上限：真的需要變大時改下面的數字並在 PR 說明原因
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const KB = 1000;
// 2026-12 量到：入口 603 kB（gzip 196，3 個檔）、首頁 734（243）、訊息頁 730（243）；上限多留約 8–10%
// 首頁與訊息頁的數字含入口（登入後打開那一頁總共要下載的量）
const BUDGET = {
  entry: { raw: 660 * KB, gzip: 215 * KB },
  'src/app/board-pages.tsx': { raw: 800 * KB, gzip: 265 * KB },
  'src/app/messages-screen.tsx': { raw: 800 * KB, gzip: 265 * KB },
};

let build;
try {
  ({ build } = await import('vite'));
} catch {
  console.log('web-bundle-budget-test：沒有安裝 vite（只裝了伺服器套件），略過');
  process.exit(0);
}

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aigile-budget-'));
try {
  await build({
    configFile: path.join(root, 'web/vite.config.ts'),
    logLevel: 'silent',
    build: { outDir, emptyOutDir: true, manifest: true, sourcemap: false },
  });
  const manifest = JSON.parse(fs.readFileSync(path.join(outDir, '.vite/manifest.json'), 'utf8'));
  const size = new Map();
  const sizeOf = file => {
    if (!size.has(file)) {
      const buf = fs.readFileSync(path.join(outDir, file));
      size.set(file, { raw: buf.length, gzip: zlib.gzipSync(buf, { level: 9 }).length });
    }
    return size.get(file);
  };
  // 一個 manifest 項目與它靜態 import 的全部 JS（不含動態 import）
  const closure = (key, seen = new Set()) => {
    const item = manifest[key];
    if (!item || seen.has(item.file)) return seen;
    seen.add(item.file);
    for (const dep of item.imports ?? []) closure(dep, seen);
    return seen;
  };
  const total = files => [...files].reduce((s, f) => ({ raw: s.raw + sizeOf(f).raw, gzip: s.gzip + sizeOf(f).gzip }), { raw: 0, gzip: 0 });
  // 入口：index.html 實際載入的 /assets/*.js（合併過的 chunk 不一定標 isEntry），再沿著靜態 import 走
  const keyOfFile = Object.fromEntries(Object.entries(manifest).map(([k, v]) => [v.file, k]));
  const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
  const entry = new Set();
  for (const [, file] of html.matchAll(/<script[^>]+src="\/(assets\/[^"]+\.js)"/g)) {
    if (keyOfFile[file]) closure(keyOfFile[file], entry);
    else entry.add(file);
  }
  if (!entry.size) throw new Error('index.html 裡找不到 /assets/*.js');
  const report = { entry: entry };
  for (const key of Object.keys(BUDGET)) {
    if (key === 'entry') continue;
    const dynKey = Object.keys(manifest).find(k => k.endsWith(key));
    if (!dynKey) throw new Error(`manifest 裡找不到 ${key}（檔案改名了？請更新 BUDGET）`);
    report[key] = closure(dynKey, new Set(entry)); // 從入口出發：入口已下載的不重算
  }
  const kb = n => (n / KB).toFixed(1) + ' kB';
  const failed = [];
  for (const [key, files] of Object.entries(report)) {
    const t = total(files);
    const cap = BUDGET[key];
    console.log(`${key}：${kb(t.raw)}（gzip ${kb(t.gzip)}），上限 ${kb(cap.raw)}（gzip ${kb(cap.gzip)}），${files.size} 個檔`);
    if (t.raw > cap.raw || t.gzip > cap.gzip) {
      const top = [...files].sort((a, b) => sizeOf(b).raw - sizeOf(a).raw).slice(0, 8);
      failed.push(`${key} 超過上限；最大的檔：\n${top.map(f => `  ${kb(sizeOf(f).raw)}  ${f}`).join('\n')}`);
    }
  }
  if (failed.length) {
    console.error(`\n${failed.join('\n')}\n多半是外框或首頁直接 import 了頁面、彈窗；改從功能的 index（lazyPage／lazyModal）引用`);
    process.exit(1);
  }
  console.log('web-bundle-budget-test：全部通過');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
