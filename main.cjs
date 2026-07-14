const { app, BrowserWindow, ipcMain, Menu, nativeImage, screen, shell, Tray } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');
const os = require('os');
const { CodexMonitor } = require('./codex-monitor.cjs');

const PORT = 37241;
const HOST = '127.0.0.1';
const BASE_WIDTH = 420;
const BASE_HEIGHT = 540;
const rendererRoot = path.join(__dirname, 'renderer');
const activities = new Map();
const priority = { 'needs-input': 4, blocked: 3, ready: 2, running: 1, idle: 0 };
const defaultSettings = {
  scale: 1,
  mouseTracking: true,
  alwaysOnTop: true,
  showStatus: true,
  showSpeech: true,
  originalInteractions: true,
  showTaskDetails: true,
  usageMonitoring: true,
  resetCards: [],
  settingsWindowScale: 1,
  settingsFontSize: 14,
  settingsTheme: 'light',
  settingsAccent: '#df7c9c',
  taskTitleFontSize: 13,
  taskProgressFontSize: 11,
  taskCardTextLines: 2,
  taskCardOffsetX: 0,
  taskCardOffsetY: 0,
  statusBubbleOffsetX: 0,
  statusBubbleOffsetY: 0,
  launchAtLogin: false,
};

let mainWindow = null;
let settingsWindow = null;
let tray = null;
let server = null;
let quitting = false;
let manualTimer = null;
let cursorTimer = null;
let settings = { ...defaultSettings };
let peeked = false;
let restoreBounds = null;
let ignoringMouse = false;
let codexMonitor = null;
let monitorData = { tasks: [], activeThreadId: '', usage: {}, daily: {}, models: {}, modelDaily: {}, tools: [], rateLimits: null, updatedAt: 0 };

function sanitizeState(value) {
  return Object.prototype.hasOwnProperty.call(priority, value) ? value : 'idle';
}

function snapshot() {
  const now = Date.now();
  for (const [key, value] of activities) {
    if (now - value.updatedAt > 24 * 60 * 60 * 1000) activities.delete(key);
  }
  const merged = new Map((monitorData.tasks || []).map(task => [task.sessionId, { ...task }]));
  for (const activity of activities.values()) {
    const detail = merged.get(activity.sessionId) || {};
    merged.set(activity.sessionId, { ...detail, ...activity,
      title: detail.title || activity.title || `Codex 任务 ${activity.sessionId.slice(0, 8)}`,
      progress: activity.progress || detail.progress || '',
      currentTool: activity.currentTool || detail.currentTool || '',
      model: activity.model || detail.model || '',
    });
  }
  const allTasks = [...merged.values()].filter(item => !item.archived).map(item => {
    if (item.state === 'running' && now - item.updatedAt > 10 * 60 * 1000) {
      return { ...item, state: 'idle', progress: '未检测到新的运行活动' };
    }
    return item;
  }).sort((a, b) => {
    const p = priority[b.state] - priority[a.state];
    return p || b.updatedAt - a.updatedAt;
  });
  const sessions = allTasks.filter(item => item.state === 'running' || item.state === 'needs-input' || item.state === 'blocked' || (item.state === 'ready' && now - item.updatedAt < 60 * 60 * 1000));
  const activeTask = monitorData.activeThreadId ? allTasks.find(item => item.sessionId === monitorData.activeThreadId) : null;
  const current = activeTask
    ? { ...activeTask, isForegroundThread: true }
    : (sessions[0] || { sessionId: 'desktop', state: 'idle', event: 'Idle', cwd: '', turnId: '', updatedAt: now });
  return {
    current, sessions, allTasks, activeThreadId: monitorData.activeThreadId || '', port: PORT,
    usage: settings.usageMonitoring ? monitorData.usage : null,
    daily: settings.usageMonitoring ? monitorData.daily : {},
    models: settings.usageMonitoring ? monitorData.models : {},
    modelDaily: settings.usageMonitoring ? monitorData.modelDaily : {},
    tools: monitorData.tools || [],
    rateLimits: settings.usageMonitoring ? monitorData.rateLimits : null,
    resetCards: settings.resetCards,
    monitorUpdatedAt: monitorData.updatedAt || 0,
  };
}

function publish() {
  const data = snapshot();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('pet-state', data);
  return data;
}

function applyEvent(event) {
  const sessionId = String(event.sessionId || event.session_id || 'codex');
  const state = sanitizeState(String(event.state || 'idle'));
  activities.set(sessionId, {
    sessionId,
    state,
    event: String(event.event || event.hook_event_name || state),
    cwd: String(event.cwd || ''),
    turnId: String(event.turnId || event.turn_id || ''),
    model: String(event.model || ''),
    currentTool: String(event.toolName || event.tool_name || ''),
    progress: String(event.progress || (event.toolName || event.tool_name ? `正在使用 ${event.toolName || event.tool_name}` : '')),
    updatedAt: Date.now(),
  });
  return publish();
}

function setManualState(state) {
  if (manualTimer) clearTimeout(manualTimer);
  applyEvent({ sessionId: '_manual', state, event: '手动测试' });
  manualTimer = setTimeout(() => { activities.delete('_manual'); publish(); }, 12000);
}

function contentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return ({
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.png': 'image/png', '.moc3': 'application/octet-stream', '.webp': 'image/webp',
  })[ext] || 'application/octet-stream';
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > 1024 * 1024) { reject(new Error('Request too large')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function startServer() {
  server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${HOST}:${PORT}`);
      if (url.pathname === '/api/state' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(snapshot())); return;
      }
      if (url.pathname === '/api/settings' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(settings)); return;
      }
      if (url.pathname === '/api/usage' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(snapshot())); return;
      }
      if (url.pathname === '/api/event' && req.method === 'POST') {
        const data = applyEvent(JSON.parse(await readBody(req) || '{}'));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, current: data.current })); return;
      }
      if (url.pathname === '/api/capture' && req.method === 'GET' && mainWindow && !mainWindow.isDestroyed()) {
        const target = !app.isPackaged && url.searchParams.get('window') === 'settings' && settingsWindow && !settingsWindow.isDestroyed() ? settingsWindow : mainWindow;
        const image = await target.webContents.capturePage();
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
        res.end(image.toPNG()); return;
      }
      const requestPath = url.pathname === '/' ? '/index.html' : url.pathname;
      const decoded = decodeURIComponent(requestPath).replace(/^[/\\]+/, '');
      const filePath = path.normalize(path.join(rendererRoot, decoded));
      if (!filePath.startsWith(rendererRoot)) { res.writeHead(403); res.end('Forbidden'); return; }
      const data = await fs.promises.readFile(filePath);
      res.writeHead(200, { 'Content-Type': contentType(filePath), 'Cache-Control': 'no-cache' });
      res.end(data);
    } catch (error) {
      res.writeHead(error.code === 'ENOENT' ? 404 : 500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(error.code === 'ENOENT' ? 'Not found' : String(error.message || error));
    }
  });
  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(PORT, HOST, resolve); });
}

function dataFile(name) { return path.join(app.getPath('userData'), name); }

function loadPosition() {
  try {
    const value = JSON.parse(fs.readFileSync(dataFile('window-position.json'), 'utf8'));
    if (Number.isFinite(value.x) && Number.isFinite(value.y)) return value;
  } catch {}
  return {};
}

function savePosition() {
  if (!mainWindow || mainWindow.isDestroyed() || peeked) return;
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    const bounds = mainWindow.getBounds();
    fs.writeFileSync(dataFile('window-position.json'), JSON.stringify({
      ...bounds, right: bounds.x + bounds.width, bottom: bounds.y + bounds.height,
    }));
  } catch {}
}

function loadSettings() {
  try { settings = sanitizeSettings({ ...defaultSettings, ...JSON.parse(fs.readFileSync(dataFile('settings.json'), 'utf8')) }); }
  catch { settings = { ...defaultSettings }; }
}

function sanitizeSettings(value) {
  const resetCards = Array.isArray(value.resetCards) ? value.resetCards.slice(0, 50).map(card => ({
    id: cleanSettingText(card?.id, 80) || `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    name: cleanSettingText(card?.name, 60) || '重置卡',
    expiresAt: Number.isFinite(Number(card?.expiresAt)) ? Number(card.expiresAt) : 0,
  })).filter(card => card.expiresAt > 0) : [];
  return {
    scale: Math.max(0.6, Math.min(1.5, Number(value.scale) || 1)),
    mouseTracking: value.mouseTracking !== false,
    alwaysOnTop: value.alwaysOnTop !== false,
    showStatus: value.showStatus !== false,
    showSpeech: value.showSpeech !== false,
    originalInteractions: value.originalInteractions !== false,
    showTaskDetails: value.showTaskDetails !== false,
    usageMonitoring: value.usageMonitoring !== false,
    resetCards,
    settingsWindowScale: Math.max(0.75, Math.min(1.4, Number(value.settingsWindowScale) || 1)),
    settingsFontSize: Math.max(11, Math.min(20, Math.round(Number(value.settingsFontSize) || 14))),
    settingsTheme: ['light', 'dark', 'system'].includes(value.settingsTheme) ? value.settingsTheme : 'light',
    settingsAccent: /^#[0-9a-f]{6}$/i.test(String(value.settingsAccent || '')) ? String(value.settingsAccent) : '#df7c9c',
    taskTitleFontSize: Math.max(10, Math.min(22, Math.round(Number(value.taskTitleFontSize) || 13))),
    taskProgressFontSize: Math.max(9, Math.min(20, Math.round(Number(value.taskProgressFontSize) || 11))),
    taskCardTextLines: Math.max(1, Math.min(5, Math.round(Number(value.taskCardTextLines) || 2))),
    taskCardOffsetX: Math.max(-160, Math.min(160, Math.round(Number(value.taskCardOffsetX) || 0))),
    taskCardOffsetY: Math.max(-160, Math.min(160, Math.round(Number(value.taskCardOffsetY) || 0))),
    statusBubbleOffsetX: Math.max(-160, Math.min(160, Math.round(Number(value.statusBubbleOffsetX) || 0))),
    statusBubbleOffsetY: Math.max(-160, Math.min(160, Math.round(Number(value.statusBubbleOffsetY) || 0))),
    launchAtLogin: value.launchAtLogin === true,
  };
}

function cleanSettingText(value, max) { return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max); }

function petWindowDimensions(value = settings) {
  const scale = value.scale;
  const upwardOffset = Math.max(0, -Math.min(0, value.taskCardOffsetY || 0, value.statusBubbleOffsetY || 0));
  const topSafetyArea = upwardOffset > 0 ? upwardOffset + 20 : 0;
  return {
    width: Math.round(BASE_WIDTH * scale),
    height: Math.round(BASE_HEIGHT * scale) + topSafetyArea,
    topSafetyArea,
  };
}

function saveSettings() {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(dataFile('settings.json'), JSON.stringify(settings, null, 2));
  } catch {}
}

function publishSettings() {
  for (const win of [mainWindow, settingsWindow]) {
    if (win && !win.isDestroyed()) win.webContents.send('pet-settings', settings);
  }
}

function applySettings(resize = true) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (resize) {
      const old = mainWindow.getBounds();
      const { width, height } = petWindowDimensions();
      mainWindow.setBounds({ x: old.x + old.width - width, y: old.y + old.height - height, width, height }, false);
      mainWindow.webContents.setZoomFactor(1);
    }
    mainWindow.setAlwaysOnTop(settings.alwaysOnTop, settings.alwaysOnTop ? 'floating' : 'normal');
  }
  app.setLoginItemSettings({ openAtLogin: settings.launchAtLogin, path: process.execPath });
  publishSettings();
  rebuildTrayMenu();
}

function updateSettings(patch) {
  const before = petWindowDimensions(settings);
  settings = sanitizeSettings({ ...settings, ...(patch || {}) });
  const after = petWindowDimensions(settings);
  saveSettings();
  applySettings(before.width !== after.width || before.height !== after.height);
  return settings;
}

function restoreFromPeek() {
  if (!peeked) return false;
  peeked = false;
  if (mainWindow && !mainWindow.isDestroyed() && restoreBounds) mainWindow.setBounds(restoreBounds, false);
  restoreBounds = null;
  rebuildTrayMenu();
  return true;
}

function peekAtEdge() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (peeked) { restoreFromPeek(); return; }
  restoreBounds = mainWindow.getBounds();
  const work = screen.getDisplayMatching(restoreBounds).workArea;
  const visible = Math.max(78, Math.round(105 * settings.scale));
  const leftDistance = Math.abs(restoreBounds.x - work.x);
  const rightDistance = Math.abs(work.x + work.width - (restoreBounds.x + restoreBounds.width));
  const x = leftDistance <= rightDistance ? work.x - restoreBounds.width + visible : work.x + work.width - visible;
  const y = Math.max(work.y, Math.min(restoreBounds.y, work.y + work.height - restoreBounds.height));
  peeked = true;
  mainWindow.setPosition(x, y, false);
  rebuildTrayMenu();
}

function showPet() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  restoreFromPeek();
  mainWindow.showInactive();
}

function openSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) { settingsWindow.show(); settingsWindow.focus(); return; }
  settingsWindow = new BrowserWindow({
    width: 940, height: 740, minWidth: 760, minHeight: 620, resizable: true, maximizable: true, minimizable: true,
    title: '嘉然宠物设置', backgroundColor: '#fff7fa', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const qaPane = !app.isPackaged && process.env.DIANA_QA_PANE ? `?pane=${encodeURIComponent(process.env.DIANA_QA_PANE)}` : '';
  settingsWindow.loadURL(`http://${HOST}:${PORT}/settings.html${qaPane}`);
  settingsWindow.on('closed', () => { settingsWindow = null; });
}

function showContextMenu() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setIgnoreMouseEvents(false);
  ignoringMouse = false;
  Menu.buildFromTemplate([
    { label: '随机互动', click: () => mainWindow?.webContents.send('pet-random-action') },
    {
      label: '互动动作', submenu: [
        ['开心', 'Tap笑- 脸'], ['害羞', 'Tap害羞-中间刘海'], ['生气', 'Tap生气 -领结'],
        ['委屈', 'Tap哭 -眼角'], ['摇一摇', 'Shake'], ['抱阿草', 'Tap抱阿草-左手'],
        ['摸耳朵', 'Tap耳朵-发卡'], ['打瞌睡', 'Tap打瞌睡- 呆毛'], ['左侧头发', 'Tap左头发'],
        ['右侧头发', 'Tap右头发'], ['歪头', 'Tap摇头- 身体'], ['左蝴蝶结', 'Tap= =  左蝴蝶结'],
      ].map(([label, motion]) => ({ label, click: () => mainWindow?.webContents.send('pet-play-action', motion) })),
    },
    { label: peeked ? '恢复宠物' : '隐藏到屏幕边缘', click: () => peekAtEdge() },
    { label: '宠物设置…', click: () => openSettingsWindow() },
    { type: 'separator' },
    { label: '打开 Codex', click: () => shell.openExternal('codex://') },
    { label: '关闭宠物', click: () => { quitting = true; app.quit(); } },
  ]).popup({ window: mainWindow });
}

function rebuildTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开 Codex', click: () => shell.openExternal('codex://') },
    { label: mainWindow?.isVisible() ? '隐藏嘉然' : '显示嘉然', click: () => mainWindow?.isVisible() ? mainWindow.hide() : showPet() },
    { label: peeked ? '恢复宠物' : '隐藏到屏幕边缘', click: () => peekAtEdge() },
    { label: '宠物设置…', click: () => openSettingsWindow() },
    { type: 'separator' },
    {
      label: '测试 Codex 状态（12 秒）', submenu: [
        { label: 'Idle', click: () => setManualState('idle') },
        { label: 'Running', click: () => setManualState('running') },
        { label: 'Needs input', click: () => setManualState('needs-input') },
        { label: 'Ready', click: () => setManualState('ready') },
        { label: 'Blocked', click: () => setManualState('blocked') },
      ],
    },
    { type: 'separator' },
    { label: '退出', click: () => { quitting = true; app.quit(); } },
  ]));
}

function createWindow() {
  const saved = loadPosition();
  const { width, height } = petWindowDimensions();
  const x = Number.isFinite(saved.right) ? saved.right - width : saved.x;
  const y = Number.isFinite(saved.bottom) ? saved.bottom - height : saved.y;
  mainWindow = new BrowserWindow({
    width, height, x, y,
    transparent: true, frame: false, resizable: false, alwaysOnTop: settings.alwaysOnTop,
    skipTaskbar: true, hasShadow: false, show: false, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  mainWindow.webContents.setZoomFactor(1);
  mainWindow.setAlwaysOnTop(settings.alwaysOnTop, settings.alwaysOnTop ? 'floating' : 'normal');
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  if (!app.isPackaged) {
    const qaDir = path.join(__dirname, 'qa');
    fs.mkdirSync(qaDir, { recursive: true });
    const logPath = path.join(qaDir, 'renderer.log');
    mainWindow.webContents.on('console-message', (_event, detailsOrLevel, legacyMessage) => {
      const level = typeof detailsOrLevel === 'object' ? detailsOrLevel.level : detailsOrLevel;
      const message = typeof detailsOrLevel === 'object' ? detailsOrLevel.message : legacyMessage;
      fs.appendFileSync(logPath, `${new Date().toISOString()} [${level}] ${message}\n`);
    });
  }
  mainWindow.loadURL(`http://${HOST}:${PORT}/index.html`);
  mainWindow.once('ready-to-show', () => { mainWindow.showInactive(); publish(); publishSettings(); });
  mainWindow.on('moved', savePosition);
  mainWindow.on('close', event => {
    if (!quitting) { event.preventDefault(); mainWindow.hide(); rebuildTrayMenu(); }
  });
  mainWindow.on('show', rebuildTrayMenu);
  mainWindow.on('hide', rebuildTrayMenu);
}

function startCursorTracking() {
  if (cursorTimer) clearInterval(cursorTimer);
  cursorTimer = setInterval(() => {
    if (!settings.mouseTracking || !mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) return;
    const cursor = screen.getCursorScreenPoint();
    const bounds = mainWindow.getBounds();
    mainWindow.webContents.send('global-cursor', { x: cursor.x - bounds.x, y: cursor.y - bounds.y });
  }, 33);
}

function createTray() {
  const iconPath = path.join(__dirname, 'build', 'icon.png');
  tray = new Tray(nativeImage.createFromPath(iconPath).resize({ width: 32, height: 32 }));
  tray.setToolTip('嘉然 Diana Codex Pet');
  tray.on('click', () => { if (peeked || !mainWindow?.isVisible()) showPet(); else shell.openExternal('codex://'); });
  rebuildTrayMenu();
}

ipcMain.handle('pet:get-state', () => snapshot());
ipcMain.handle('pet:set-manual-state', (_event, state) => { setManualState(sanitizeState(state)); return snapshot(); });
ipcMain.handle('pet:get-settings', () => settings);
ipcMain.handle('pet:update-settings', (_event, patch) => updateSettings(patch));
ipcMain.handle('pet:primary-action', () => ({ restored: restoreFromPeek() }));
ipcMain.handle('pet:open-codex', () => shell.openExternal('codex://'));
ipcMain.handle('pet:open-settings', () => openSettingsWindow());
ipcMain.handle('pet:hide', () => mainWindow?.hide());
ipcMain.on('pet:show-context-menu', () => showContextMenu());
ipcMain.on('pet:set-passthrough', (_event, ignore) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const next = Boolean(ignore);
  if (next === ignoringMouse) return;
  ignoringMouse = next;
  mainWindow.setIgnoreMouseEvents(next, next ? { forward: true } : undefined);
});
ipcMain.on('pet:move-by', (_event, deltaX, deltaY) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  restoreFromPeek();
  const dx = Math.round(Number(deltaX) || 0);
  const dy = Math.round(Number(deltaY) || 0);
  if (!dx && !dy) return;
  const [x, y] = mainWindow.getPosition();
  mainWindow.setPosition(x + dx, y + dy, false);
});

const gotLock = !app.isPackaged || app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on('second-instance', () => showPet());
  app.whenReady().then(async () => {
    loadSettings();
    await startServer();
    createWindow();
    createTray();
    startCursorTracking();
    applySettings(false);
    codexMonitor = new CodexMonitor(path.join(os.homedir(), '.codex'), data => {
      monitorData = data;
      publish();
    });
    codexMonitor.start();
    if (!app.isPackaged && process.env.DIANA_QA_SETTINGS === '1') setTimeout(openSettingsWindow, 1200);
  });
  app.on('before-quit', () => {
    quitting = true;
    if (cursorTimer) clearInterval(cursorTimer);
    codexMonitor?.stop();
    savePosition();
    if (server) server.close();
  });
  app.on('window-all-closed', () => {});
}
