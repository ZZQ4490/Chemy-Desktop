'use strict';
/* Chemy & 化英社 化学竞赛题库 — Electron 桌面版
 * 在本机回环地址上托管 dist/（保证 Web Worker、fetch、PDF/Word 导出行为与网页版完全一致），
 * 并以独立窗口展示；下载走系统「另存为」对话框，外部链接交给系统浏览器。 */
const { app, BrowserWindow, Menu, dialog, shell, session } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');

const APP_NAME = 'Chemy 化学竞赛题库';
const argv = process.argv.slice(1);
const SELF_TEST = argv.includes('--self-test');
const SMOKE = argv.includes('--smoke');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.ico': 'image/x-icon', '.pdf': 'application/pdf', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
};

function argValue(name) {
  const eq = argv.find(a => a.startsWith(name + '='));
  if (eq) return eq.slice(name.length + 1);
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function readConfig() {
  const spots = [
    app.isPackaged ? path.join(process.resourcesPath, 'config.json') : null,
    path.join(__dirname, 'config.json')
  ].filter(Boolean);
  for (const p of spots) {
    try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { /* try next */ }
  }
  return {};
}

function resolveDistDir() {
  const cfg = readConfig();
  // Offline edition: the data directory is resolved without any absolute path on the build machine.
  //  - packaged (Electron): resources/dist (bundled), or resources/<cfg.distDir> / <exeDir>/<cfg.distDir>
  //  - source (npm start): ../dist next to desktop-electron/, or <cwd>/dist
  const raw = [argValue('--dist-dir'), process.env.CHEMY_DIST_DIR, cfg.distDir, 'dist'].filter(Boolean);
  const candidates = [];
  for (const item of raw) {
    if (path.isAbsolute(item)) { candidates.push(path.resolve(item)); continue; }
    if (app.isPackaged) {
      candidates.push(path.resolve(process.resourcesPath, item));
      candidates.push(path.resolve(path.dirname(app.getPath('exe')), item));
    } else {
      candidates.push(path.resolve(__dirname, item));
      candidates.push(path.resolve(__dirname, '..', item));
      candidates.push(path.resolve(process.cwd(), item));
    }
  }
  if (app.isPackaged) candidates.push(path.join(process.resourcesPath, 'dist'));
  candidates.push(path.resolve(__dirname, '..', 'dist'));
  const unique = [...new Set(candidates)];
  for (const c of unique) {
    if (fs.existsSync(path.join(c, 'index.html')) && fs.existsSync(path.join(c, 'questions.json'))) return c;
  }
  const err = new Error('未找到 Chemy 题库数据目录（需包含 index.html 与 questions.json）。\n已检查：\n' + unique.join('\n'));
  err.code = 'NO_DIST';
  throw err;
}

function startServer(distDir) {
  let port = 0;
  const root = path.resolve(distDir);
  const server = http.createServer((req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      let rel = decodeURIComponent(url.pathname);
      if (rel === '/api/health') {
        const body = JSON.stringify({ ok: true, app: 'ChemyLibrary', shell: 'electron', version: app.getVersion(), distDir: root, port });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
        return res.end(body);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
      if (rel.endsWith('/')) rel += 'index.html';
      const file = path.resolve(root, '.' + rel);
      if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
      fs.stat(file, (err, st) => {
        if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
        const headers = {
          'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
          'Cache-Control': 'no-cache', 'Accept-Ranges': 'bytes'
        };
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
        let start = 0, end = st.size - 1, status = 200;
        if (range && (range[1] || range[2])) {
          if (range[1]) { start = Number(range[1]); if (range[2]) end = Math.min(Number(range[2]), end); }
          else { start = Math.max(0, st.size - Number(range[2])); }
          if (start > end || start >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
          status = 206; headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
        }
        headers['Content-Length'] = end - start + 1;
        res.writeHead(status, headers);
        if (req.method === 'HEAD') return res.end();
        fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
      });
    } catch (_) { res.writeHead(400); res.end(); }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { port = server.address().port; resolve({ server, port, root }); });
  });
}

// ---- 窗口状态记忆 ----
const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');
function loadState() {
  try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch (_) { return {}; }
}
function saveState(win) {
  try {
    const maximized = win.isMaximized();
    const b = maximized ? (loadState().bounds || win.getNormalBounds()) : win.getBounds();
    fs.writeFileSync(stateFile(), JSON.stringify({ bounds: b, maximized, zoom: win.webContents.getZoomFactor() }));
  } catch (_) { /* ignore */ }
}

function buildMenu(win) {
  const wc = () => win.webContents;
  const zoom = d => wc().setZoomFactor(Math.min(3, Math.max(0.5, wc().getZoomFactor() + d)));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: '文件', submenu: [
      { label: '打印当前页…', accelerator: 'CmdOrCtrl+P', click: () => wc().print() },
      { type: 'separator' },
      { label: '退出', accelerator: 'Alt+F4', role: 'quit' }
    ] },
    { label: '视图', submenu: [
      { label: '后退', accelerator: 'Alt+Left', click: () => wc().canGoBack() && wc().goBack() },
      { label: '前进', accelerator: 'Alt+Right', click: () => wc().canGoForward() && wc().goForward() },
      { label: '重新加载', accelerator: 'CmdOrCtrl+R', click: () => wc().reload() },
      { type: 'separator' },
      { label: '放大', accelerator: 'CmdOrCtrl+=', click: () => zoom(0.1) },
      { label: '放大 ', accelerator: 'CmdOrCtrl+Plus', visible: false, click: () => zoom(0.1) },
      { label: '缩小', accelerator: 'CmdOrCtrl+-', click: () => zoom(-0.1) },
      { label: '实际大小', accelerator: 'CmdOrCtrl+0', click: () => wc().setZoomFactor(1) },
      { type: 'separator' },
      { label: '全屏', accelerator: 'F11', click: () => win.setFullScreen(!win.isFullScreen()) },
      { label: '开发者工具', accelerator: 'F12', click: () => wc().toggleDevTools() }
    ] },
    { label: '帮助', submenu: [
      { label: '关于', click: () => dialog.showMessageBox(win, { type: 'info', title: APP_NAME, message: APP_NAME,
        detail: `版本 ${app.getVersion()}（Electron ${process.versions.electron}）\n题库目录：${win.__distDir}` }) }
    ] }
  ]));
}

function createWindow(url, distDir, { show = true } = {}) {
  const st = loadState();
  const b = st.bounds || {};
  const win = new BrowserWindow({
    width: b.width || 1380, height: b.height || 880, x: b.x, y: b.y, minWidth: 900, minHeight: 600,
    show: false, title: APP_NAME, backgroundColor: '#ffffff', autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.ico'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  });
  win.__distDir = distDir;
  if (st.maximized && show) win.maximize();
  win.webContents.on('did-finish-load', () => { if (st.zoom) win.webContents.setZoomFactor(st.zoom); });
  win.once('ready-to-show', () => { if (show) win.show(); });
  win.on('close', () => saveState(win));
  win.on('page-title-updated', e => e.preventDefault());

  const origin = new URL(url).origin;
  // 站内导航保持在窗口内，其余（如 GitHub 源文件链接）交给系统浏览器
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:/i.test(target) && new URL(target).origin !== origin) shell.openExternal(target);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, target) => {
    if (new URL(target).origin !== origin) { e.preventDefault(); if (/^https?:/i.test(target)) shell.openExternal(target); }
  });
  win.webContents.on('render-process-gone', (_e, d) => {
    if (d.reason !== 'clean-exit') win.webContents.reload();
  });
  buildMenu(win);
  win.loadURL(url);
  return win;
}

function setupDownloads() {
  // 未设置 savePath 时 Electron 会弹出系统「另存为」对话框；这里补充完成提示并可定位文件
  session.defaultSession.on('will-download', (_event, item, wc) => {
    const win = BrowserWindow.fromWebContents(wc) || BrowserWindow.getAllWindows()[0];
    item.once('done', (_e, state) => {
      if (state === 'completed' && win && !win.isDestroyed()) {
        const saved = item.getSavePath();
        dialog.showMessageBox(win, { type: 'info', title: '下载完成', message: path.basename(saved),
          detail: saved, buttons: ['打开所在文件夹', '关闭'], defaultId: 1, cancelId: 1, noLink: true })
          .then(r => { if (r.response === 0) shell.showItemInFolder(saved); }).catch(() => {});
      } else if (state === 'interrupted' && win && !win.isDestroyed()) {
        dialog.showErrorBox('下载失败', `${item.getFilename()} 未能保存，请重试。`);
      }
    });
  });
}

async function selfTest(distDir) {
  const { server, port } = await startServer(distDir);
  const checked = {};
  try {
    for (const rel of ['/api/health', '/', '/questions.json', '/banks.json', '/pdf-worker.js', '/ext-pdf-render.js',
      '/assets/ccs-watermark.jpg', '/assets/ccs-brand-logo.svg', '/favicon.svg', '/assets/huayingshe-watermark.jpg']) {
      const r = await fetch(`http://127.0.0.1:${port}${rel}`);
      const buf = Buffer.from(await r.arrayBuffer());
      if (r.status !== 200 || !buf.length) throw new Error(`Unexpected response for ${rel}: ${r.status}`);
      checked[rel] = buf.length;
    }
    const trav = await fetch(`http://127.0.0.1:${port}/..%2f..%2fWORK_STATE.md`);
    if (trav.status === 200) throw new Error('path traversal not blocked');
    console.log(JSON.stringify({ ok: true, app: 'ChemyLibrary', shell: 'electron', version: app.getVersion(),
      electron: process.versions.electron, distDir, port, checkedBytes: checked }, null, 2));
    return 0;
  } finally { server.close(); }
}

async function smoke(distDir) {
  const { server, port } = await startServer(distDir);
  const errors = [];
  let code = 0;
  try {
    const win = new BrowserWindow({ show: false, width: 1380, height: 880, webPreferences: { sandbox: true, contextIsolation: true } });
    win.webContents.on('console-message', e => { if (e.level === 'error') errors.push(e.message); });
    win.webContents.session.webRequest.onCompleted(d => { if (d.statusCode >= 400) errors.push(`HTTP ${d.statusCode} ${d.url}`); });
    await win.loadURL(`http://127.0.0.1:${port}/?source=huayingshe`);
    const wait = async (expr, ms = 20000) => {
      const t = Date.now();
      while (Date.now() - t < ms) {
        if (await win.webContents.executeJavaScript(expr)) return true;
        await new Promise(r => setTimeout(r, 200));
      }
      return false;
    };
    const loaded = await wait(`/道题/.test(document.getElementById('library-status')?.textContent||'')`);
    const status = await win.webContents.executeJavaScript(`document.getElementById('library-status')?.textContent`);
    const dialogs = await win.webContents.executeJavaScript(
      `['export-dialog','bank-dialog','search-dialog'].every(id=>typeof document.getElementById(id)?.showModal==='function')`);
    const exportButtons = await win.webContents.executeJavaScript(
      `['export-start','export-answers','export-word-questions','export-word-answers','export-print-questions','export-print-answers'].every(id=>!!document.getElementById(id))`);
    const wmControls = await win.webContents.executeJavaScript(
      `['export-wm-mode','export-wm-text','export-wm-file','export-wm-position','export-wm-opacity','export-wm-scale'].every(id=>!!document.getElementById(id))`);
    const worker = await win.webContents.executeJavaScript(
      `new Promise(r=>{try{const w=new Worker('pdf-worker.js');w.onmessage=()=>{};w.onerror=()=>r(false);setTimeout(()=>{w.terminate();r(true)},600)}catch(e){r(false)}})`);
    const ok = loaded && dialogs && exportButtons && wmControls && worker && errors.length === 0;
    console.log(JSON.stringify({ ok, app: 'ChemyLibrary', shell: 'electron', electron: process.versions.electron,
      libraryStatus: status, dialogsSupported: dialogs, exportButtons, wmControls, workerStarts: worker, errors }, null, 2));
    code = ok ? 0 : 1;
    win.destroy();
  } finally { server.close(); }
  return code;
}

const single = !SELF_TEST && !SMOKE && app.requestSingleInstanceLock();
if (!SELF_TEST && !SMOKE && !single) {
  app.quit();
} else {
  app.whenReady().then(async () => {
    let distDir;
    try { distDir = resolveDistDir(); }
    catch (e) {
      if (SELF_TEST || SMOKE) { console.error(e.message); app.exit(1); return; }
      dialog.showErrorBox(`${APP_NAME} 启动失败`, e.message); app.exit(1); return;
    }
    if (SELF_TEST) { try { app.exit(await selfTest(distDir)); } catch (e) { console.error(e.message); app.exit(1); } return; }
    if (SMOKE) { try { app.exit(await smoke(distDir)); } catch (e) { console.error(e.message); app.exit(1); } return; }

    setupDownloads();
    const { port } = await startServer(distDir);
    let win = createWindow(`http://127.0.0.1:${port}/`, distDir);
    app.on('second-instance', () => { if (win.isMinimized()) win.restore(); win.show(); win.focus(); });
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) win = createWindow(`http://127.0.0.1:${port}/`, distDir); });
  });
  app.on('window-all-closed', () => app.quit());
}
